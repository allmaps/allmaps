import {
  and,
  eq,
  exists,
  gt,
  gte,
  isNotNull,
  isNull,
  lte,
  ne,
  notExists,
  notInArray,
  or,
  sql
} from 'drizzle-orm'
import { schema, type Db, type DbOrTx } from '@allmaps/db'
import {
  mapProcessors,
  type MapColorsTask,
  type ProcessingQueue
} from '../processing.js'
import type { ProminentColor } from '../types.js'
import { thumbnailProcessorVersion } from './thumbnails.js'

const {
  maps,
  images,
  derivedMetadata: thumbnails,
  mapDerivedMetadata: results
} = schema

const kind = 'prominentColors'
const processor = mapProcessors[kind]

type MapColumns = Pick<
  typeof maps,
  'map' | 'id' | 'imageId' | 'latest' | 'archived' | 'resourceMask'
>
function inputs(map: MapColumns) {
  // v1 maps store their mask under pixelMask and their dimensions under image.
  const mask = sql<
    [number, number][]
  >`coalesce(${map.map}->'resourceMask', ${map.map}->'pixelMask')`
  const width = sql<number>`coalesce((${map.map}#>>'{resource,width}')::int, (${map.map}#>>'{image,width}')::int, ${images.width})`
  const height = sql<number>`coalesce((${map.map}#>>'{resource,height}')::int, (${map.map}#>>'{image,height}')::int, ${images.height})`
  const checksum = sql<string>`md5(jsonb_build_array(${mask}, ${width}, ${height}, ${thumbnails.sourceChecksum}, ${thumbnails.processorVersion}, extract(epoch from ${thumbnails.computedAt}))::text)`
  const eligible = and(
    eq(map.latest, true),
    eq(map.archived, false),
    eq(images.archived, false),
    isNotNull(map.resourceMask),
    gt(width, 0),
    gt(height, 0)
  )
  return { mask, width, height, checksum, eligible }
}

const currentThumbnail = and(
  eq(thumbnails.imageId, images.id),
  eq(thumbnails.kind, 'thumbnails'),
  eq(thumbnails.sourceChecksum, images.checksum),
  gte(thumbnails.processorVersion, thumbnailProcessorVersion)
)

function colorInputs(db: DbOrTx, imageId: string) {
  const { mask, width, height, checksum, eligible } = inputs(maps)
  return db
    .select({
      mapId: maps.id,
      imageId: maps.imageId,
      mask: mask.as('mask'),
      width: width.as('width'),
      height: height.as('height'),
      checksum: checksum.as('input_checksum'),
      changedAt: sql`greatest(${maps.updatedAt}, ${thumbnails.computedAt})`.as(
        'changed_at'
      )
    })
    .from(maps)
    .innerJoin(images, eq(images.id, maps.imageId))
    .innerJoin(thumbnails, currentThumbnail)
    .where(and(eq(maps.imageId, imageId), eligible))
    .as('color_inputs')
}

// All callers hold the image row lock, including Live and thumbnail publication.
export async function refreshMapColorInputs(db: DbOrTx, imageId: string) {
  const source = colorInputs(db, imageId)
  await db
    .delete(results)
    .where(
      and(
        eq(results.imageId, imageId),
        eq(results.kind, kind),
        lte(results.processorVersion, processor.version),
        notInArray(results.mapId, db.select({ id: source.mapId }).from(source))
      )
    )
  const changed = await db
    .insert(results)
    .select(
      db
        .select({
          imageId: source.imageId,
          mapId: source.mapId,
          kind: sql<string>`${kind}`.as('kind'),
          inputChecksum: source.checksum,
          processorVersion: sql<number>`${processor.version}::integer`.as(
            'processor_version'
          ),
          computedAt: sql`null::timestamptz`.as('computed_at'),
          value: sql`null::jsonb`.as('value')
        })
        .from(source)
        .where(sql`true`)
    )
    .onConflictDoUpdate({
      target: [results.imageId, results.mapId, results.kind],
      set: {
        inputChecksum: sql`excluded.input_checksum`,
        processorVersion: processor.version,
        computedAt: null,
        value: null
      },
      setWhere: and(
        lte(results.processorVersion, processor.version),
        or(
          ne(results.inputChecksum, sql`excluded.input_checksum`),
          ne(results.processorVersion, processor.version)
        )
      )
    })
    .returning()
  return changed.length > 0
}

export function currentMapColors(db: DbOrTx, map: MapColumns) {
  const { checksum, eligible } = inputs(map)
  const query = db
    .select({ value: results.value })
    .from(results)
    .innerJoin(images, eq(images.id, results.imageId))
    .innerJoin(thumbnails, currentThumbnail)
    .where(
      and(
        eligible,
        eq(results.imageId, map.imageId),
        eq(results.mapId, map.id),
        eq(results.kind, kind),
        eq(results.processorVersion, processor.version),
        eq(results.inputChecksum, checksum),
        isNotNull(results.computedAt)
      )
    )
  return sql<ProminentColor[] | null>`${query}`
}

export function needsMapColorSchedule(db: DbOrTx) {
  const { checksum, eligible } = inputs(maps)
  return exists(
    db
      .select({ id: maps.id })
      .from(maps)
      .innerJoin(thumbnails, currentThumbnail)
      .where(
        and(
          eq(maps.imageId, images.id),
          eligible,
          notExists(
            db
              .select({ id: results.mapId })
              .from(results)
              .where(
                and(
                  eq(results.imageId, maps.imageId),
                  eq(results.mapId, maps.id),
                  eq(results.kind, kind),
                  or(
                    gt(results.processorVersion, processor.version),
                    and(
                      eq(results.processorVersion, processor.version),
                      eq(results.inputChecksum, checksum),
                      isNotNull(results.computedAt)
                    )
                  )
                )
              )
          )
        )
      )
  )
}

// Group masks from the same image so one R2 read and WebP decode can serve several maps.
export async function enqueueMapColors(
  db: Db,
  queue: ProcessingQueue,
  imageId: string,
  backfill = false
) {
  const source = colorInputs(db, imageId)
  const pending = await db
    .select({
      mapId: results.mapId,
      inputChecksum: results.inputChecksum,
      ageSeconds: sql<number>`floor(extract(epoch from now() - ${source.changedAt}))::int`
    })
    .from(results)
    .innerJoin(
      source,
      and(
        eq(source.mapId, results.mapId),
        eq(source.imageId, results.imageId),
        eq(source.checksum, results.inputChecksum)
      )
    )
    .where(
      and(
        eq(results.imageId, imageId),
        eq(results.kind, kind),
        eq(results.processorVersion, processor.version),
        isNull(results.computedAt)
      )
    )
    .orderBy(source.changedAt, results.mapId)
  const messages = []
  for (let i = 0; i < pending.length; i += 8) {
    const group = pending.slice(i, i + 8)
    const age = backfill
      ? Math.max(0, Math.min(...group.map((row) => row.ageSeconds)))
      : 0
    messages.push({
      body: {
        type: 'map-colors' as const,
        imageId,
        maps: group.map(({ mapId, inputChecksum }) => ({
          mapId,
          inputChecksum
        }))
      },
      contentType: 'json' as const,
      delaySeconds: Math.max(0, processor.quietSeconds - age)
    })
  }
  for (let i = 0; i < messages.length; i += 100)
    await queue.sendBatch(messages.slice(i, i + 100))
}

type ColorMap = { mask: [number, number][]; width: number; height: number }
export async function processMapColors(
  db: Db,
  imageId: string,
  queuedMaps: MapColorsTask['maps'],
  loadDetector: () => Promise<(map: ColorMap) => ProminentColor[]>
) {
  if (!queuedMaps.length) return
  await db.transaction(async (tx) => {
    // The publisher overwrites stable R2 keys under the image lock. Read the
    // thumbnail under that same lock, so the pixels match the publication.
    await tx
      .select({ id: images.id })
      .from(images)
      .where(eq(images.id, imageId))
      .for('share')
    const source = colorInputs(tx, imageId)
    const rows = await tx
      .select({
        mapId: results.mapId,
        mask: source.mask,
        width: source.width,
        height: source.height
      })
      .from(results)
      .innerJoin(
        source,
        and(
          eq(source.mapId, results.mapId),
          eq(source.imageId, results.imageId),
          eq(source.checksum, results.inputChecksum)
        )
      )
      .where(
        and(
          eq(results.imageId, imageId),
          eq(results.kind, kind),
          eq(results.processorVersion, processor.version),
          isNull(results.computedAt),
          or(
            ...queuedMaps.map(({ mapId, inputChecksum }) =>
              and(
                eq(results.mapId, mapId),
                eq(results.inputChecksum, inputChecksum)
              )
            )
          )
        )
      )
      .orderBy(results.mapId)
      .for('update', { of: results, skipLocked: true })
    if (!rows.length) return
    const detect = await loadDetector()
    for (const row of rows) {
      await tx
        .update(results)
        .set({ value: detect(row), computedAt: sql`now()` })
        .where(
          and(
            eq(results.imageId, imageId),
            eq(results.mapId, row.mapId),
            eq(results.kind, kind)
          )
        )
    }
  })
}
