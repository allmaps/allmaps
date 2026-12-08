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
import { httpProcessingQueue } from '@allmaps/api-shared/processing'
import { getPgContext } from '@allmaps/db'
import { root, safeError } from '@allmaps/tools-setup'
import { countCandidates, enqueueBackfill } from './backfill.ts'

function positiveLimit(value: string) {
  const limit = Number(value)
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new InvalidArgumentError('Limit must be a positive integer')
  return limit
}

export function backfillCommand() {
  return new Command()
    .name('pnpm iiif:backfill')
    .description('Queue existing IIIF resources for processing')
    .addArgument(
      new Argument('<job>', 'Resources to backfill').choices([
        'years',
        'thumbnails'
      ] as const)
    )
    .addOption(
      new Option('--env <environment>')
        .choices(['dev', 'production'] as const)
        .makeOptionMandatory()
    )
    .showHelpAfterError()
    .option('--limit <count>', 'Maximum queue messages', positiveLimit)
    .option('--dry-run', 'Count candidates without queueing')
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
      if (!environment.DATABASE_URL)
        throw new Error('Set DATABASE_URL for the selected environment')
      const { db, close } = getPgContext(environment.DATABASE_URL, {
        maxConnections: 1
      })
      try {
        if (options.dryRun) {
          const eligible = await countCandidates(db, job)
          const selected = Math.min(eligible, options.limit ?? Infinity)
          console.log(
            `${options.env} ${job}: ${eligible} eligible, ${selected} would be queued`
          )
          return
        }

        const queue = httpProcessingQueue(environment)
        if (!queue)
          throw new Error(
            'Set CLOUDFLARE_ACCOUNT_ID, IIIF_QUEUE_ID and IIIF_QUEUE_TOKEN for the selected environment'
          )
        const accepted = await enqueueBackfill(db, job, queue, options.limit)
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
