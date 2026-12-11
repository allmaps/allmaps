import { and, eq, gt, lte, isNotNull, notExists, or, sql } from 'drizzle-orm'
import { schema, type Db, type DbOrTx, type DbMap } from '@allmaps/db'
import {
  batchImportTasks,
  mapProcessors,
  type MapAnalysisTask,
  type ProcessingQueue
} from '../processing.js'
import type { MapAnalysis } from '../types.js'

const { maps, images, mapDerivedMetadata: results } = schema
const processor = mapProcessors.analysis
const kind = 'analysis'
type MapRevision = Pick<
  typeof maps,
  'imageId' | 'id' | 'checksum' | 'latest' | 'archived'
>

function sameMap(map: MapRevision) {
  return and(
    eq(results.imageId, map.imageId),
    eq(results.mapId, map.id),
    eq(results.kind, kind)
  )
}

export function currentMapAnalysis(db: DbOrTx, map: MapRevision) {
  const query = db
    .select({ summary: sql`${results.value}->'summary'` })
    .from(results)
    .innerJoin(images, eq(images.id, results.imageId))
    .where(
      and(
        sameMap(map),
        eq(map.latest, true),
        eq(map.archived, false),
        eq(images.archived, false),
        eq(results.processorVersion, processor.version),
        eq(results.inputChecksum, map.checksum),
        isNotNull(results.computedAt)
      )
    )
  return sql<MapAnalysis['summary'] | null>`${query}`
}

// The stored schemas guarantee that present points are coordinate pairs.
const hasThreeGcps = sql`exists (
  select 1 from jsonb_each(${maps.map}->'gcps') as g(id, point)
  where jsonb_typeof(coalesce(point->'resource', point->'image')) = 'array'
    and jsonb_typeof(coalesce(point->'geo', point->'world')) = 'array'
  offset 2
)`

function pendingAnalysis(db: DbOrTx) {
  return and(
    hasThreeGcps,
    eq(maps.latest, true),
    eq(maps.archived, false),
    eq(images.archived, false),
    notExists(
      db
        .select({ mapId: results.mapId })
        .from(results)
        .where(
          and(
            sameMap(maps),
            or(
              gt(results.processorVersion, processor.version),
              and(
                eq(results.processorVersion, processor.version),
                eq(results.inputChecksum, maps.checksum),
                isNotNull(results.computedAt)
              )
            )
          )
        )
    )
  )
}

export function countPendingMapAnalysis(db: Db) {
  return db
    .select({ count: sql<number>`count(*)`.mapWith(Number) })
    .from(maps)
    .innerJoin(images, eq(images.id, maps.imageId))
    .where(pendingAnalysis(db))
    .then(([row]) => row.count)
}

export async function enqueueMapAnalysis(
  db: Db,
  queue: ProcessingQueue,
  options: { imageId?: string; limit?: number } = {}
) {
  let after: { imageId: string; mapId: string } | undefined
  let sent = 0
  while (sent < (options.limit ?? Infinity)) {
    const pageSize = Math.min(100, (options.limit ?? Infinity) - sent)
    const page = await db
      .select({
        imageId: maps.imageId,
        mapId: maps.id,
        checksum: maps.checksum,
        age: sql<number>`floor(extract(epoch from now() - ${maps.updatedAt}))::int`
      })
      .from(maps)
      .innerJoin(images, eq(images.id, maps.imageId))
      .where(
        and(
          pendingAnalysis(db),
          options.imageId ? eq(maps.imageId, options.imageId) : undefined,
          after
            ? sql`(${maps.imageId}, ${maps.id}) > (${after.imageId}, ${after.mapId})`
            : undefined
        )
      )
      .orderBy(maps.imageId, maps.id)
      .limit(pageSize)
    if (!page.length) break
    const tasks = page.map(({ imageId, mapId, checksum }) => ({
      type: 'map-analysis' as const,
      imageId,
      mapId,
      checksum
    }))
    let index = 0
    for (const batch of batchImportTasks(tasks)) {
      await queue.sendBatch(
        batch.map((message) => ({
          ...message,
          delaySeconds: Math.max(
            0,
            processor.quietSeconds - Math.max(0, page[index++].age)
          )
        }))
      )
    }
    sent += page.length
    if (page.length < pageSize) break
    after = page[page.length - 1]
  }
  return sent
}

export async function processMapAnalysis(
  db: Db,
  task: MapAnalysisTask,
  analyze: (map: DbMap) => MapAnalysis
) {
  const revision = and(
    eq(maps.imageId, task.imageId),
    eq(maps.id, task.mapId),
    eq(maps.checksum, task.checksum)
  )
  const [source] = await db
    .select({ map: maps.map })
    .from(maps)
    .innerJoin(images, eq(images.id, maps.imageId))
    .where(and(revision, pendingAnalysis(db)))
  if (!source) return

  // Release the database connection while the analyzer runs. An edit, archive
  // or competing analysis can commit in the meantime, so recheck under lock.
  const value = analyze(source.map)
  await db.transaction(async (tx) => {
    const [image] = await tx
      .select({ id: images.id })
      .from(images)
      .where(and(eq(images.id, task.imageId), eq(images.archived, false)))
      .for('share')
    if (!image) return
    const [current] = await tx
      .select({ id: maps.id })
      .from(maps)
      .where(
        and(
          revision,
          hasThreeGcps,
          eq(maps.latest, true),
          eq(maps.archived, false)
        )
      )
      .for('update')
    if (!current) return
    const key = and(
      eq(results.imageId, task.imageId),
      eq(results.mapId, task.mapId),
      eq(results.kind, kind)
    )
    const [previous] = await tx
      .select({
        processorVersion: results.processorVersion,
        inputChecksum: results.inputChecksum,
        computedAt: results.computedAt
      })
      .from(results)
      .where(key)
    if (
      previous &&
      (previous.processorVersion > processor.version ||
        (previous.processorVersion === processor.version &&
          previous.inputChecksum === task.checksum &&
          previous.computedAt))
    )
      return
    const result = {
      inputChecksum: task.checksum,
      processorVersion: processor.version,
      computedAt: sql`now()`,
      value
    }
    await tx
      .insert(results)
      .values({ imageId: task.imageId, mapId: task.mapId, kind, ...result })
      .onConflictDoUpdate({
        target: [results.imageId, results.mapId, results.kind],
        set: result,
        setWhere: lte(results.processorVersion, processor.version)
      })
  })
}
