import { afterAll, beforeAll, expect, test } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { drizzle } from 'drizzle-orm/pglite'
import { relations } from '@allmaps/db/schema'
import type { Db } from '@allmaps/db'
import { initializePglite } from '../../../tools/apis/src/migrations.ts'
import { createPagination } from '../../../packages/api-shared/src/shared/pagination.ts'
import type { Pagination } from '../../../packages/api-shared/src/shared/pagination.ts'
import {
  queryImages,
  queryCanvases,
  queryManifests
} from '../../../packages/api-shared/src/queries/iiif.ts'
import { queryMaps } from '../../../packages/api-shared/src/queries/maps.ts'
import { queryUsers } from '../../../packages/api-shared/src/queries/auth.ts'
import {
  listOrganizations,
  listOrganizationsWithUsers
} from '../../../packages/api-shared/src/queries/organizations.ts'
import { toDbMap3 } from '../../../packages/api-shared/src/shared/maps.ts'
import type { ApiMap } from '../../../packages/api-shared/src/types.ts'
import { fixtureMap } from './fixtures/map.ts'

const secret = 'pagination-integration-test-secret'
const base = 'https://api.example'
let client: PGlite
let db: Db
const ids = Array.from({ length: 8 }, (_, i) =>
  i.toString(16).padStart(16, '0')
)

function link(headers: Record<string, string | number>, relation: string) {
  return [
    ...String(headers.Link ?? '').matchAll(/<([^>]+)>; rel="([^"]+)"/g)
  ].find((match) => match[2] === relation)?.[1]
}

type PageResult<T> = {
  data: T
  next: string | undefined
  previous: string | undefined
}

async function fetchPage<T>(
  url: string,
  order: string,
  query: (pagination: Pagination) => Promise<T>
): Promise<PageResult<T>> {
  const set = { headers: {} as Record<string, string | number> }
  const pagination = await createPagination(
    new Request(url),
    set,
    secret,
    'admin',
    order
  )
  const data = await query(pagination)
  return {
    data,
    next: link(set.headers, 'next'),
    previous: link(set.headers, 'prev')
  }
}

async function readPages<Row>(
  url: string,
  order: string,
  query: (pagination: Pagination) => Promise<Row[]>
) {
  const pages: Row[][] = []
  let next: string | undefined = url
  while (next) {
    const result: PageResult<Row[]> = await fetchPage(next, order, query)
    if (result.previous) {
      const back = await fetchPage(result.previous, order, query)
      expect(back.data).toEqual(pages.at(-1))
    }
    pages.push(result.data)
    next = result.next
  }
  return pages
}

function resourceIds(rows: { id: string }[]) {
  return rows.map((row) => row.id.split('/').at(-1))
}

beforeAll(async () => {
  client = await PGlite.create({ extensions: { postgis } })
  await initializePglite(client)
  db = drizzle({ client, relations })
  // Seed tied names/timestamps and IIIF relationships without network requests.
  for (const [i, id] of ids.entries()) {
    const uri = `https://pagination.test/images/${id}`
    await client.query(
      'INSERT INTO iiif.images (id, uri, width, height) VALUES ($1,$2,1000,1000)',
      [id, uri]
    )
    await client.query(
      'INSERT INTO iiif.canvases (id, uri, width, height) VALUES ($1,$2,1000,1000)',
      [id, `https://pagination.test/canvases/${id}`]
    )
    await client.query('INSERT INTO iiif.manifests (id, uri) VALUES ($1,$2)', [
      id,
      `https://pagination.test/manifests/${id}`
    ])
    await client.query(
      'INSERT INTO iiif.canvases_images (canvas_id,image_id) VALUES ($1,$1)',
      [id]
    )
    await client.query(
      'INSERT INTO iiif.manifests_canvases (manifest_id,canvas_id) VALUES ($1,$1)',
      [id]
    )
    await client.query(
      "INSERT INTO organizations (id,name,slug,created_at) VALUES ($1,'Pagination Test',$2,now())",
      [id, `pagination-${i}`]
    )
    await client.query(
      "INSERT INTO users (id,full_name,email,created_at) VALUES ($1,'Pagination User',$2,$3)",
      [id, `pagination-${i}@example.test`, `2026-01-01 00:00:00.00000${i % 3}`]
    )
    const map = await toDbMap3({
      ...fixtureMap,
      id,
      resource: { ...fixtureMap.resource, id: uri }
    })
    map.resource.id = id
    await client.query(
      `INSERT INTO maps (id,image_id,checksum,image_checksum,version,updated_at,data,geo_mask,resource_mask)
      VALUES ($1,$1,$1,$1,1,$2,$3,ST_GeomFromText('POLYGON((4 52,5 52,5 53,4 53,4 52))',4326),
      CASE WHEN $4 THEN NULL ELSE ST_GeomFromText('POLYGON((0 0,1000 0,1000 1000,0 1000,0 0))') END)`,
      [id, `2026-01-01 00:00:00.00000${i % 3}+00`, JSON.stringify(map), i < 3]
    )
  }
  // Duplicate map IDs with distinct checksum/version keys exercise full-key ties.
  await client.query(
    `INSERT INTO maps (id,image_id,checksum,image_checksum,version,updated_at,data,geo_mask,resource_mask)
      SELECT id,image_id,checksum,image_checksum,version+1,updated_at,data,geo_mask,resource_mask FROM maps WHERE id=$1`,
    [ids[0]]
  )
  await client.query(
    `INSERT INTO maps (id,image_id,checksum,image_checksum,version,updated_at,data,geo_mask,resource_mask)
      SELECT id,image_id,$2,image_checksum,version,updated_at,data,geo_mask,resource_mask FROM maps WHERE id=$1 AND version=1`,
    [ids[0], 'ffffffffffffffff']
  )
  await client.query(
    "INSERT INTO organization_urls (organization_id,url,type) VALUES ($1,'pagination.test','domain')",
    [ids[0]]
  )
  await client.query(
    "INSERT INTO members (id,organization_id,user_id,role,created_at) VALUES ('pagination-member',$1,$2,'owner',now())",
    [ids[0], ids[0]]
  )
}, 60000)

afterAll(async () => {
  await client?.close()
})

test.each([
  ['images', queryImages],
  ['canvases', queryCanvases],
  ['manifests', queryManifests]
] as const)(
  '%s pages preserve organization filters and support backward traversal',
  async (resource, query) => {
    const execute = async (
      pagination: Pagination
    ): Promise<{ id: string }[]> => {
      const rows = await query(base, db, { pagination, organizationId: ids[0] })
      if (!Array.isArray(rows)) throw new Error('Expected a collection')
      return rows
    }
    const pages = await readPages(
      `${base}/${resource}?limit=3`,
      `${resource}:id:v1`,
      execute
    )
    expect(pages.map(resourceIds)).toEqual([
      ids.slice(0, 3),
      ids.slice(3, 6),
      ids.slice(6)
    ])
    const empty = await fetchPage<unknown>(
      `${base}/${resource}?limit=3&georeferenced=false`,
      `${resource}:id:v1`,
      (pagination) =>
        query(base, db, {
          pagination,
          georeferenced: false,
          organizationId: ids[0]
        })
    )
    expect(empty.data).toEqual([])
  }
)

test('organization name ties and page-scoped membership details', async () => {
  const options = { organizationIds: ids }
  const execute = (pagination: Pagination) =>
    listOrganizationsWithUsers(db, base, { ...options, pagination })
  const first = await fetchPage(
    `${base}/organizations?limit=3`,
    'organizations:name:v1',
    execute
  )
  expect(resourceIds(first.data)).toEqual(ids.slice(0, 3))
  expect(first.data[0].users).toHaveLength(1)
  const second = await fetchPage(first.next!, 'organizations:name:v1', execute)
  expect(resourceIds(second.data)).toEqual(ids.slice(3, 6))
  const back = await fetchPage(
    second.previous!,
    'organizations:name:v1',
    (pagination) => listOrganizations(db, base, { ...options, pagination })
  )
  expect(resourceIds(back.data)).toEqual(ids.slice(0, 3))
})

test.each([false, true])(
  'users retain timestamp microseconds and ties (relationships=%s)',
  async (withOrganizations) => {
    const execute = (pagination: Pagination) =>
      queryUsers(db, base, undefined, withOrganizations, 'admin', pagination)
    const expected = await client.query<{ id: string }>(
      'SELECT id FROM users WHERE is_anonymous=false ORDER BY created_at,id'
    )
    const pages = await readPages(
      `${base}/users?limit=2`,
      'users:created:v1',
      execute
    )
    expect(resourceIds(pages.flat())).toEqual(
      expected.rows.map((row) => row.id)
    )
  }
)

test.each([false, true])(
  'map keysets handle timestamps, ties and nullable scales (spatial=%s)',
  async (spatial) => {
    const params = spatial
      ? { containedBy: [51, 3, 54, 6] as [number, number, number, number] }
      : {}
    const order = spatial ? 'maps:scale:v1' : 'maps:updated:v1'
    const execute = (pagination: Pagination) =>
      queryMaps(
        base,
        db,
        { ...params, pagination },
        { singular: false }
      ) as Promise<ApiMap[]>
    const expected = await client.query<{ checksum: string }>(
      `SELECT checksum FROM maps WHERE latest AND geo_mask IS NOT NULL ORDER BY ${spatial ? 'scale' : 'updated_at'} DESC NULLS FIRST,id DESC,image_id DESC,checksum DESC,version DESC`
    )
    const pages = await readPages(`${base}/maps?limit=2`, order, execute)
    expect(
      pages.flat().map((row) => row._allmaps!.version.split('@').at(-1))
    ).toEqual(expected.rows.map((row) => row.checksum))
  }
)

test('map rendering preserves GeoJSON and AnnotationPage bodies and complete responses', async () => {
  for (const format of ['geojson', 'annotation'] as const) {
    const page = await fetchPage(
      `${base}/maps?limit=2`,
      'maps:updated:v1',
      (pagination) =>
        queryMaps(
          base,
          db,
          { pagination },
          { singular: false, format, id: `${base}/maps` }
        )
    )
    const body = page.data as unknown as {
      type: string
      features?: unknown[]
      items?: unknown[]
    }
    expect(body.type).toBe(
      format === 'geojson' ? 'FeatureCollection' : 'AnnotationPage'
    )
    expect(body.features ?? body.items).toHaveLength(2)
    expect(page.next).toBeDefined()
  }
  const complete = await fetchPage(
    `${base}/maps?limit=2`,
    'maps:updated:v1',
    (pagination) =>
      queryMaps(
        base,
        db,
        { pagination },
        { singular: false, resultScope: 'complete' }
      )
  )
  expect(complete.data).toHaveLength(ids.length + 2)
  expect(complete.next).toBeUndefined()
})
