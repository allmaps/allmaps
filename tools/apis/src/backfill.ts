import { needsMapColorSchedule } from '@allmaps/api-shared/map-processes'
import timers from 'node:timers/promises'
import { and, asc, count, gt } from 'drizzle-orm'
import { schema, type Db } from '@allmaps/db'
import { manifestNeedsYears, thumbnailEligible } from '@allmaps/api-shared/db'
import type { ProcessingQueue } from '@allmaps/api-shared/processing'

export type BackfillJob = 'years' | 'thumbnails' | 'prominent-colors'

function candidates(db: Db, job: BackfillJob) {
  if (job === 'years')
    return { table: schema.manifests, where: manifestNeedsYears(db) }

  return {
    table: schema.images,
    where:
      job === 'prominent-colors'
        ? needsMapColorSchedule(db)
        : thumbnailEligible(db)
  }
}

export async function countCandidates(db: Db, job: BackfillJob) {
  const { table, where } = candidates(db, job)
  return db.$count(table, where)
}

export async function countThumbnailCandidates(db: Db) {
  const { images } = schema
  const [result] = await db
    .select({ eligible: count(), ready: count(images.data) })
    .from(images)
    .where(thumbnailEligible(db))
  return { ...result, missingInfo: result.eligible - result.ready }
}

type BackfillResource = { id: string; uri: string }

function thumbnailRounds(images: BackfillResource[]) {
  const rounds: BackfillResource[][] = []
  const nextRoundByHostname = new Map<string, number>()

  for (const image of images) {
    const hostname = URL.parse(image.uri)?.hostname ?? ''
    const round = nextRoundByHostname.get(hostname) ?? 0
    if (!rounds[round]) rounds[round] = []
    rounds[round].push(image)
    nextRoundByHostname.set(hostname, round + 1)
  }

  return rounds
}

type ThumbnailOptions = {
  defer?: (hostname: string) => boolean
  checkpoint?: {
    load(): Promise<string | undefined>
    save(after?: string): Promise<void>
  }
  deadline?: number
}

export async function runBackfill(
  db: Db,
  job: BackfillJob,
  processRound: (ids: string[]) => Promise<unknown>,
  limit = Infinity,
  thumbnails: ThumbnailOptions = {}
) {
  const { table, where } = candidates(db, job)
  const { defer, deadline } = thumbnails
  const checkpoint =
    job === 'thumbnails' && limit === Infinity
      ? thumbnails.checkpoint
      : undefined
  let after = await checkpoint?.load()
  if (after) console.log('Resuming thumbnail backfill after', after)
  let processed = 0

  while (processed < limit) {
    const pageSize = Math.min(100, limit - processed)
    const page = await db
      .select({ id: table.id, uri: table.uri })
      .from(table)
      .where(and(where, after ? gt(table.id, after) : undefined))
      .orderBy(asc(table.id))
      .limit(pageSize)
    if (!page.length) {
      if (after) await checkpoint?.save()
      break
    }

    const rounds = job === 'thumbnails' ? thumbnailRounds(page) : [page]
    for (const round of rounds) {
      const selected = defer
        ? round.filter(({ uri }) => !defer(URL.parse(uri)?.hostname ?? ''))
        : round
      if (!selected.length) continue
      // The processed count spans pages, so the first round on a new page waits too.
      if (job === 'thumbnails' && processed > 0) await timers.setTimeout(2000)
      await processRound(selected.map(({ id }) => id))
      processed += selected.length
    }
    // Publisher rounds reorder IDs. Only advance after the entire page.
    after = page[page.length - 1].id
    const finished = page.length < pageSize
    await checkpoint?.save(finished ? undefined : after)
    if (finished) break
    if (deadline && Date.now() >= deadline) {
      console.log('Pausing thumbnail backfill after', after)
      break
    }
  }
  return processed
}

export function enqueueYears(db: Db, queue: ProcessingQueue, limit?: number) {
  return runBackfill(
    db,
    'years',
    (ids) =>
      queue.sendBatch(
        ids.map((manifestId) => ({
          body: { type: 'metadata', manifestId, kind: 'year' },
          contentType: 'json'
        }))
      ),
    limit
  )
}
