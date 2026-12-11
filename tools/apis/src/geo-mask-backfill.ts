import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Command, InvalidArgumentError } from '@commander-js/extra-typings'
import { computeGeoMask, geoMaskGeometry } from '@allmaps/api-live/geo-mask'
import { dbMapToDbMap3, parseStoredDbMap } from '@allmaps/api-shared'
import { getPgContext, schema, type Db } from '@allmaps/db'
import { InsufficientControlPointsError } from '@allmaps/transform'
import { safeError } from '@allmaps/tools-setup'
import { and, eq, isNotNull, sql } from 'drizzle-orm'

const { maps } = schema
type Revision = Pick<
  typeof maps.$inferSelect,
  'id' | 'imageId' | 'checksum' | 'version'
>

function encodeCursor(row: Revision) {
  return Buffer.from(
    JSON.stringify([row.id, row.imageId, row.checksum, row.version])
  ).toString('base64url')
}

function decodeCursor(cursor: string): Revision {
  const values: unknown = JSON.parse(
    Buffer.from(cursor, 'base64url').toString('utf8')
  )
  if (
    !Array.isArray(values) ||
    values.length !== 4 ||
    !values.slice(0, 3).every((value) => typeof value === 'string') ||
    !Number.isSafeInteger(values[3])
  )
    throw new Error('Invalid geoMask cursor')
  const [id, imageId, checksum, version] = values
  return { id, imageId, checksum, version }
}

const active = and(eq(maps.latest, true), eq(maps.archived, false))

export async function backfillGeoMasks(
  db: Db,
  options: {
    dryRun?: boolean
    limit?: number
    after?: string
  } = {}
) {
  let after = options.after ? decodeCursor(options.after) : undefined
  const result = {
    scanned: 0,
    changed: 0,
    skipped: 0,
    failed: 0,
    cursor: options.after
  }
  while (result.scanned < (options.limit ?? Infinity)) {
    const rows = await db
      .select({
        id: maps.id,
        imageId: maps.imageId,
        checksum: maps.checksum,
        version: maps.version,
        map: maps.map,
        hasFootprint: isNotNull(maps.geoMask)
      })
      .from(maps)
      .where(
        and(
          active,
          after &&
            sql`
              (${maps.id}, ${maps.imageId}, ${maps.checksum}, ${maps.version}) >
              (${after.id}, ${after.imageId}, ${after.checksum}, ${after.version})`
        )
      )
      .orderBy(maps.id, maps.imageId, maps.checksum, maps.version)
      .limit(Math.min(100, (options.limit ?? Infinity) - result.scanned))
    if (!rows.length) break

    for (const row of rows) {
      result.scanned++
      try {
        const footprint = computeGeoMask(
          dbMapToDbMap3(parseStoredDbMap(row.map))
        )
        if (!footprint) {
          if (row.hasFootprint)
            throw new Error('Cannot recompute existing footprint')
          result.skipped++
          continue
        }
        const geometry = geoMaskGeometry(footprint)
        // Compare coordinates, not just bounding boxes or topological equality.
        // Match the exact active revision again in case Live saved an edit.
        const changed = and(
          active,
          eq(maps.id, row.id),
          eq(maps.imageId, row.imageId),
          eq(maps.checksum, row.checksum),
          eq(maps.version, row.version),
          sql`ST_AsEWKB(${maps.geoMask}) IS DISTINCT FROM ST_AsEWKB(${geometry})`
        )
        const matches = options.dryRun
          ? await db.select({ id: maps.id }).from(maps).where(changed)
          : await db
              .update(maps)
              .set({ geoMask: geometry })
              .where(changed)
              .returning({ id: maps.id })
        result.changed += matches.length
      } catch (error) {
        if (
          !row.hasFootprint &&
          error instanceof InsufficientControlPointsError
        ) {
          result.skipped++
          continue
        }
        result.failed++
        console.error(
          'geoMask backfill failed',
          row.id,
          row.imageId,
          row.version,
          safeError(error)
        )
      }
    }
    after = rows[rows.length - 1]
    result.cursor = encodeCursor(after)
    console.log(JSON.stringify(result))
  }
  return result
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  await new Command()
    .description(
      'Recompute geographic footprints for the latest active map revisions'
    )
    .option('--dry-run', 'Compute and compare footprints without writing')
    .option('--after <cursor>', 'Resume after a completed batch')
    .option('--limit <count>', 'Maximum map revisions to inspect', (value) => {
      const count = Number(value)
      if (!Number.isSafeInteger(count) || count < 1)
        throw new InvalidArgumentError('Expected a positive integer')
      return count
    })
    .action(async (options) => {
      if (!process.env.DATABASE_URL)
        throw new Error('Set DATABASE_URL to the target database')
      const { db, close } = getPgContext(process.env.DATABASE_URL, {
        maxConnections: 1
      })
      try {
        const result = await backfillGeoMasks(db, options)
        console.log(
          options.dryRun ? 'Dry run complete' : 'Backfill complete',
          result
        )
        if (result.failed) process.exitCode = 1
      } finally {
        await close()
      }
    })
    .parseAsync()
    .catch((error) => {
      console.error(safeError(error))
      process.exitCode = 1
    })
}
