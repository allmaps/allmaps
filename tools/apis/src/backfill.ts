import timers from 'node:timers/promises'
import { and, asc, gt } from 'drizzle-orm'
import { schema, type Db } from '@allmaps/db'
import { manifestNeedsYears, thumbnailEligible } from '@allmaps/api-shared/db'
import type {
  ProcessingQueue,
  ProcessingTask
} from '@allmaps/api-shared/processing'

export type BackfillJob = 'years' | 'thumbnails'

function candidates(db: Db, job: BackfillJob) {
  if (job === 'years')
    return { table: schema.manifests, where: manifestNeedsYears(db) }

  return { table: schema.images, where: thumbnailEligible(db) }
}

export async function countCandidates(db: Db, job: BackfillJob) {
  const { table, where } = candidates(db, job)
  return db.$count(table, where)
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

export async function enqueueBackfill(
  db: Db,
  job: BackfillJob,
  queue: ProcessingQueue,
  limit = Infinity
) {
  const { table, where } = candidates(db, job)
  let after: string | undefined
  let accepted = 0

  while (accepted < limit) {
    const pageSize = Math.min(100, limit - accepted)
    const page = await db
      .select({ id: table.id, uri: table.uri })
      .from(table)
      .where(and(where, after ? gt(table.id, after) : undefined))
      .orderBy(asc(table.id))
      .limit(pageSize)
    if (!page.length) break

    const rounds = job === 'thumbnails' ? thumbnailRounds(page) : [page]
    for (const round of rounds) {
      // The accepted count spans pages, so the first round on a new page waits too.
      if (job === 'thumbnails' && accepted > 0) await timers.setTimeout(2000)
      const messages = round.map(({ id }) => {
        const body: ProcessingTask =
          job === 'years'
            ? { type: 'metadata', manifestId: id, kind: 'year' }
            : { type: 'thumbnail', imageId: id }
        return { body, contentType: 'json' as const }
      })
      await queue.sendBatch(messages)
      accepted += round.length
    }
    after = page[page.length - 1].id
    if (page.length < pageSize) break
  }
  return accepted
}
