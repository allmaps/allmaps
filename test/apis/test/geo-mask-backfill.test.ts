import { createHash } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { expect, it } from 'vitest'
import { validateGeoreferencedMap } from '@allmaps/annotation'
import { schema, type DbMap3 } from '@allmaps/db'
import { backfillGeoMasks } from '../../../tools/apis/src/geo-mask-backfill.ts'
import { createTestContext } from './helpers/context.ts'
import scroll from './fixtures/haikou-quantu.json' with { type: 'json' }

it('refines the scroll on save and repairs only changed active footprints', async ({
  onTestFinished
}) => {
  const { db, shareDb, close } = await createTestContext()
  onTestFinished(close)
  const map = validateGeoreferencedMap(scroll)
  if (Array.isArray(map)) throw new Error('Expected one map')
  const { id: uri, width, height } = map.resource
  await db.insert(schema.images).values({
    id: createHash('sha1').update(uri).digest('hex').slice(0, 16),
    uri,
    width,
    height,
    data: {
      id: uri,
      type: 'ImageService3',
      profile: 'level2',
      protocol: 'http://iiif.io/api/image',
      width,
      height
    }
  })
  await shareDb.saveMaps([map])
  await shareDb.flushPendingSnapshots()

  const { maps } = schema
  const read = () =>
    db
      .select({
        id: maps.id,
        points: sql<number>`ST_NPoints(${maps.geoMask})`,
        geometry: sql<string>`ST_AsEWKT(${maps.geoMask})`,
        updatedAt: maps.updatedAt
      })
      .from(maps)
      .orderBy(maps.id)
  const [original] = await read()
  expect(original.points).toBe(86) // 85 transformed vertices and ring closure

  const [row] = await db.select().from(maps)
  const coarse = sql`ST_GeomFromText('POLYGON((0 0,1 0,1 1,0 1,0 0))',4326)`
  // Leave the original revision behind the resume cursor. Exclude history and archives.
  await db.insert(maps).values([
    { ...row, geoMask: coarse, id: 'later' },
    { ...row, geoMask: coarse, id: 'old', latest: false },
    { ...row, geoMask: coarse, id: 'archived', archived: true }
  ])
  const dry = await backfillGeoMasks(db, { dryRun: true })
  expect(dry).toMatchObject({ scanned: 2, changed: 1, failed: 0 })
  expect((await read()).find((r) => r.id === 'later')?.points).toBe(5)
  const page = await backfillGeoMasks(db, { limit: 1 })
  expect(page).toMatchObject({ scanned: 1, changed: 0, failed: 0 })
  expect(await backfillGeoMasks(db, { after: page.cursor })).toMatchObject({
    scanned: 1,
    changed: 1,
    failed: 0
  })
  expect((await read()).find((r) => r.id === 'later')).toEqual({
    ...original,
    id: 'later'
  })
  expect(
    (await read())
      .filter((r) => r.id === 'old' || r.id === 'archived')
      .map((r) => r.points)
  ).toEqual([5, 5])
  expect(await backfillGeoMasks(db)).toMatchObject({
    scanned: 2,
    changed: 0,
    failed: 0
  })

  // A map that cannot be transformed must keep its last footprint.
  await db
    .update(maps)
    .set({ map: { ...row.map, gcps: {} } })
    .where(eq(maps.id, 'later'))
  expect(await backfillGeoMasks(db)).toMatchObject({ failed: 1, changed: 0 })
  expect((await read()).find((r) => r.id === 'later')?.geometry).toBe(
    original.geometry
  )
})

it('backfills a legacy map with a straight footprint and no stored geometry', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext()
  onTestFinished(close)
  const image = {
    id: 'legacy-image',
    uri: 'https://fixtures.allmaps.test/legacy',
    type: 'ImageService2' as const,
    width: 100,
    height: 100
  }
  await db.insert(schema.images).values(image)
  await db.insert(schema.maps).values({
    id: 'legacy-map',
    imageId: image.id,
    version: 1,
    checksum: 'map-version',
    imageChecksum: 'image-version',
    map: {
      id: 'legacy-map',
      version: 1,
      image,
      pixelMask: [
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100]
      ],
      gcps: {
        a: { id: 'a', image: [0, 0], world: [4, 52] },
        b: { id: 'b', image: [100, 0], world: [4.01, 52] },
        c: { id: 'c', image: [0, 100], world: [4, 51.99] }
      }
    }
  })
  expect(await backfillGeoMasks(db)).toMatchObject({
    scanned: 1,
    changed: 1,
    failed: 0
  })
  const [stored] = await db
    .select({ points: sql<number>`ST_NPoints(${schema.maps.geoMask})` })
    .from(schema.maps)
  expect(stored.points).toBe(5)
})

it('skips missing footprints with too few complete GCPs and preserves existing ones', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext()
  onTestFinished(close)
  const resource = {
    id: 'image',
    uri: 'https://fixtures.allmaps.test/incomplete',
    type: 'ImageService2' as const,
    width: 100,
    height: 100
  }
  await db.insert(schema.images).values(resource)
  const map: DbMap3 = {
    id: 'incomplete',
    version: 3,
    resource,
    resourceMask: [
      [0, 0],
      [100, 0],
      [0, 100]
    ],
    gcps: {
      a: { id: 'a', resource: [0, 0], geo: [4, 52] },
      b: { id: 'b', resource: [100, 0], geo: [4.01, 52] },
      c: { id: 'c', resource: [0, 100] }
    }
  }
  const row = {
    id: map.id,
    imageId: resource.id,
    version: 1,
    checksum: 'map-version',
    imageChecksum: 'image-version',
    map
  }
  const polygon = 'POLYGON((0 0,1 0,1 1,0 0))'
  const { maps } = schema
  await db.insert(maps).values([
    row,
    { ...row, id: 'malformed', map: { ...map, resourceMask: [] } },
    { ...row, id: 'stored', geoMask: sql`ST_GeomFromText(${polygon}, 4326)` },
    {
      ...row,
      id: 'empty',
      map: {
        ...map,
        gcps: {
          a: { id: 'a', resource: [0, 0] },
          b: { id: 'b', resource: [100, 0] }
        }
      }
    },
    { ...row, id: 'valid', map: { ...map, transformation: 'helmert' } }
  ])
  for (const dryRun of [true, false]) {
    expect(await backfillGeoMasks(db, { dryRun })).toMatchObject({
      scanned: 5,
      skipped: 2,
      failed: 2,
      changed: 1
    })
    const footprints = await db
      .select({
        id: maps.id,
        geometry: sql<string | null>`ST_AsText(${maps.geoMask})`
      })
      .from(maps)
      .orderBy(maps.id)
    expect(footprints).toEqual([
      { id: 'empty', geometry: null },
      { id: 'incomplete', geometry: null },
      { id: 'malformed', geometry: null },
      { id: 'stored', geometry: polygon },
      { id: 'valid', geometry: dryRun ? null : expect.any(String) }
    ])
  }
})
