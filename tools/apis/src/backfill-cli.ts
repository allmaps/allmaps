import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseEnv } from 'node:util'
import {
  Argument,
  Command,
  InvalidArgumentError,
  Option
} from '@commander-js/extra-typings'
import {
  countPendingMapAnalysis,
  enqueueMapAnalysis
} from '@allmaps/api-shared/map-analysis'
import { httpProcessingQueue } from '@allmaps/api-shared/processing'
import { publishThumbnails } from '@allmaps/api-shared/thumbnails'
import { ThumbnailBackfillHosts } from './thumbnail-backfill-hosts.ts'
import { eq } from 'drizzle-orm'
import {
  enqueueMapColors,
  refreshMapColorInputs
} from '@allmaps/api-shared/map-processes'
import { getPgContext, schema } from '@allmaps/db'
import { root, safeError } from '@allmaps/tools-setup'
import {
  countCandidates,
  countThumbnailCandidates,
  enqueueYears,
  runBackfill
} from './backfill.ts'

function positiveLimit(value: string) {
  const limit = Number(value)
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new InvalidArgumentError('Limit must be a positive integer')
  return limit
}

export function backfillCommand() {
  return new Command()
    .name('pnpm iiif:backfill')
    .description('Backfill IIIF years, thumbnails, map colors or map analysis')
    .addArgument(
      new Argument('<job>', 'Resources to backfill').choices([
        'years',
        'thumbnails',
        'prominent-colors',
        'map-analysis'
      ] as const)
    )
    .addOption(
      new Option('--env <environment>')
        .choices(['dev', 'production'] as const)
        .makeOptionMandatory()
    )
    .showHelpAfterError()
    .option('--limit <count>', 'Maximum resources to process', positiveLimit)
    .option('--dry-run', 'Count candidates without processing')
    .action(async (job, options) => {
      if (job === 'thumbnails' && options.env !== 'production')
        throw new Error('Thumbnail backfills require --env production')

      const profile = resolve(root, '.env.' + options.env)
      const overrides = profile + '.local'
      const environment = {
        ...parseEnv(readFileSync(profile, 'utf8')),
        ...(existsSync(overrides)
          ? parseEnv(readFileSync(overrides, 'utf8'))
          : {}),
        ...process.env
      }
      if (
        job === 'thumbnails' &&
        !options.dryRun &&
        environment.THUMBNAILS_ENABLED !== 'true'
      )
        throw new Error('Thumbnail generation is disabled for this environment')
      if (!environment.DATABASE_URL)
        throw new Error('Set DATABASE_URL for the selected environment')
      const { db, close } = getPgContext(environment.DATABASE_URL, {
        maxConnections: 1
      })
      try {
        if (options.dryRun) {
          const thumbnails =
            job === 'thumbnails'
              ? await countThumbnailCandidates(db)
              : undefined
          const eligible =
            job === 'map-analysis'
              ? await countPendingMapAnalysis(db)
              : (thumbnails?.eligible ?? (await countCandidates(db, job)))
          if (thumbnails)
            console.log(
              `${thumbnails.ready} with saved image info, ${thumbnails.missingInfo} without image info`
            )
          const selected = Math.min(eligible, options.limit ?? Infinity)
          console.log(
            `${options.env} ${job}: ${eligible} eligible, ${selected} would be selected`
          )
          return
        }

        const queue = httpProcessingQueue(environment, 'bulk')
        if (!queue)
          throw new Error(
            'Set CLOUDFLARE_ACCOUNT_ID, BULK_QUEUE_ID and IIIF_QUEUE_TOKEN for the selected environment'
          )

        if (job === 'map-analysis') {
          const count = await enqueueMapAnalysis(db, queue, {
            limit: options.limit
          })
          console.log(
            `${options.env} map-analysis: ${count} current maps queued`
          )
          return
        }
        if (job === 'prominent-colors') {
          const count = await runBackfill(
            db,
            job,
            async (ids) => {
              for (const id of ids) {
                await db.transaction(async (tx) => {
                  await tx
                    .select({ id: schema.images.id })
                    .from(schema.images)
                    .where(eq(schema.images.id, id))
                    .for('update')
                  await refreshMapColorInputs(tx, id)
                })
                await enqueueMapColors(db, queue, id, true)
              }
            },
            options.limit
          )
          console.log(count + ' images checked for map colors')
          return
        }
        if (job === 'thumbnails') {
          const backfill = await import('./thumbnail-backfill.ts')
          const bucket = backfill.productionThumbnailBucket(environment)
          const scheduled =
            environment.GITHUB_EVENT_NAME === 'schedule' && !options.limit
          const hosts = new ThumbnailBackfillHosts()
          let completed = 0
          let failures = 0
          try {
            await runBackfill(
              db,
              job,
              async (ids) => {
                for (const id of ids) {
                  let published = false
                  try {
                    published = await hosts.publish((publisherFetch) =>
                      publishThumbnails(
                        db,
                        bucket,
                        { ...backfill, publisherFetch },
                        id
                      )
                    )
                    if (!published) continue
                    await enqueueMapColors(db, queue, id)
                    completed++
                  } catch (error) {
                    failures++
                    // A published image is no longer eligible, so a failed
                    // color enqueue cannot be recovered on the next pass.
                    if (
                      error instanceof backfill.ThumbnailBucketError ||
                      (scheduled && published)
                    )
                      throw error
                    console.error(id, safeError(error))
                  }
                }
              },
              options.limit,
              {
                defer: (hostname) => hosts.defer(hostname),
                checkpoint: scheduled ? bucket.checkpoint : undefined,
                startAfter: scheduled
                  ? randomBytes(8).toString('hex')
                  : undefined,
                // Leave time for setup and the last page before the six-hour cutoff.
                deadline: scheduled ? Date.now() + 330 * 60_000 : undefined
              }
            )
          } finally {
            console.log(
              `${completed + failures} images attempted, ${failures} failed`
            )
            for (const [hostname, counts] of hosts.summary) {
              const { completed, failed, deferred, reason } = counts
              console.log(
                `${hostname}: ${completed + failed} attempted, ${completed} completed, ${failed} failed, ${deferred} deferred` +
                  (reason ? ' (last pause: ' + reason + ')' : '')
              )
            }
          }
          if (failures && (!scheduled || !completed))
            throw new Error('Some thumbnails could not be published')
          if (failures)
            console.warn(
              '::warning::' +
                failures +
                ' images failed during thumbnail backfill'
            )
          return
        }

        const accepted = await enqueueYears(db, queue, options.limit)
        console.log(`${options.env} ${job}: ${accepted} queued`)
      } finally {
        await close()
      }
    })
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  backfillCommand()
    .parseAsync()
    .catch((error) => {
      console.error(safeError(error))
      process.exitCode = 1
    })
