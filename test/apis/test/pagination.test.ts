import { afterAll, beforeAll, expect, test } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { drizzle } from 'drizzle-orm/pglite'
import { relations } from '@allmaps/db/schema'
import type { Db } from '@allmaps/db'
import { initializePglite } from '../../../tools/apis/src/migrations.ts'
import {
  createPagination,
  toDbMap3,
  type Pagination
} from '@allmaps/api-shared'
import {
  queryImages,
  queryMaps,
  queryUsers,
  createOrganization,
  updateOrganization,
  listOrganizations,
  listOrganizationsWithUsers
} from '@allmaps/api-shared/db'
import type { ApiMap } from '@allmaps/api-shared/types'
import { fixtureMap } from './fixtures/map.ts'

const secret = 'pagination-integration-test-secret'
const base = 'https://api.example'
const outsideId = 'fffffffffffffffe'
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
}

async function fetchPage<T>(
  url: string,
  order: Parameters<typeof createPagination>[4],
  query: (pagination: Pagination) => Promise<T>
): Promise<PageResult<T>> {
  const requestUrl = new URL(url)
  if (!requestUrl.searchParams.has('cursor'))
    requestUrl.searchParams.set('cursor', '*')
  const set = { headers: {} as Record<string, string | number> }
  const pagination = await createPagination(
    new Request(requestUrl),
    set,
    secret,
    'admin',
    order
  )
  const data = await query(pagination)
  return {
    data,
    next: link(set.headers, 'next')
  }
}

async function readPages<Row>(
  url: string,
  order: Parameters<typeof createPagination>[4],
  query: (pagination: Pagination) => Promise<Row[]>
) {
  const pages: Row[][] = []
  let next: string | undefined = url
  while (next) {
    const result: PageResult<Row[]> = await fetchPage(next, order, query)
    pages.push(result.data)
    next = result.next
  }
  return pages
}

function resourceIds(rows: { id: string }[]) {
  return rows.map((row) => row.id.split('/').at(-1))
}

async function seedIiifResources(id: string, domain: string) {
  const uri = `https://${domain}/images/${id}`
  await client.query(
    'INSERT INTO iiif.images (id, uri, width, height) VALUES ($1,$2,1000,1000)',
    [id, uri]
  )
  await client.query(
    'INSERT INTO iiif.canvases (id, uri, width, height) VALUES ($1,$2,1000,1000)',
    [id, `https://${domain}/canvases/${id}`]
  )
  await client.query('INSERT INTO iiif.manifests (id, uri) VALUES ($1,$2)', [
    id,
    `https://${domain}/manifests/${id}`
  ])
  await client.query(
    'INSERT INTO iiif.canvases_images (canvas_id,image_id) VALUES ($1,$1)',
    [id]
  )
  await client.query(
    'INSERT INTO iiif.manifests_canvases (manifest_id,canvas_id) VALUES ($1,$1)',
    [id]
  )
  return uri
}

beforeAll(async () => {
  client = await PGlite.create({ extensions: { postgis } })
  await initializePglite(client)
  db = drizzle({ client, relations })
  // Seed tied names/timestamps and IIIF relationships without network requests.
  for (const [i, id] of ids.entries()) {
    const uri = await seedIiifResources(id, 'pagination.test')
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
      [
        id,
        i === ids.length - 1
          ? '2025-12-31 23:59:59+00'
          : `2026-01-01 00:00:00.00000${i % 3}+00`,
        JSON.stringify(map),
        i < 3
      ]
    )
  }
  await seedIiifResources(outsideId, 'outside.test')
  await client.query(
    "INSERT INTO organization_urls (organization_id,url,type) VALUES ($1,'outside.test','domain')",
    [ids[1]]
  )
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

test('browse only the organization’s ungeoreferenced images across pages', async () => {
  const expected = ['aaaaaaaaaaaaaaa1', 'aaaaaaaaaaaaaaa2', 'aaaaaaaaaaaaaaa3']
  for (const id of expected) await seedIiifResources(id, 'pagination.test')
  const pages = await readPages(
    `${base}/organizations/${ids[0]}/images?georeferenced=false&limit=2`,
    'images:id:v1',
    async (pagination) => {
      const rows = await queryImages(base, db, {
        organizationId: ids[0],
        georeferenced: false,
        pagination
      })
      if (!Array.isArray(rows)) throw new Error('Expected a collection')
      return rows
    }
  )
  expect(pages.map(resourceIds)).toEqual([
    expected.slice(0, 2),
    expected.slice(2)
  ])
})

test('ordinary image ID lookups preserve repeated IDs and input order', async () => {
  const imageIds = [ids[2], ids[0], ids[0], ids[1]]
  const rows = await queryImages(base, db, { imageIds })
  if (!Array.isArray(rows)) throw new Error('Expected a collection')
  expect(resourceIds(rows)).toEqual(imageIds)
})

test('organization name limits fit the cursor and index', async () => {
  const name = '\u0001'.repeat(254) + '🗺'
  const organization = await createOrganization(db, base, {
    name,
    slug: 'long-name'
  })
  expect(organization?.name).toBe(name)
  const organizationId = organization!.id.split('/').at(-1)!
  const pages = await readPages(
    `${base}/organizations?limit=1`,
    'organizations:name:v1',
    (pagination) =>
      listOrganizations(db, base, {
        organizationIds: [ids[0], organizationId],
        pagination
      })
  )
  expect(
    pages
      .flat()
      .map((row) => row.name)
      .sort()
  ).toEqual([name, 'Pagination Test'].sort())
  const oversized = name + 'x'
  await expect(
    createOrganization(db, base, { name: oversized, slug: 'too-long' })
  ).rejects.toMatchObject({ status: 400 })
  await expect(
    updateOrganization(db, base, organizationId, { name: oversized })
  ).rejects.toMatchObject({ status: 400 })
  await expect(
    client.query('UPDATE organizations SET name=$1 WHERE id=$2', [
      oversized,
      organizationId
    ])
  ).rejects.toMatchObject({ constraint: 'organizations_name_length' })
})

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
})

test('user pages retain timestamp microseconds and ties', async () => {
  const execute = (pagination: Pagination) =>
    queryUsers(db, base, undefined, true, 'admin', pagination)
  const expected = await client.query<{ id: string }>(
    'SELECT id FROM users WHERE is_anonymous=false ORDER BY created_at,id'
  )
  const pages = await readPages(
    `${base}/users?limit=2`,
    'users:created:v1',
    execute
  )
  expect(resourceIds(pages.flat())).toEqual(expected.rows.map((row) => row.id))
})

test.each([false, true])(
  'map keysets handle timestamps, ties and nullable scales (spatial=%s)',
  async (spatial) => {
    const params = spatial
      ? { intersectsWith: [52.5, 4.5] as [number, number] }
      : {}
    const order = spatial ? 'maps:scale:v1' : 'maps:updated:v1'
    const execute = (pagination: Pagination) =>
      queryMaps(
        base,
        'https://thumbnails.example',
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

test('manifest domains match linked images once before limiting a page', async ({
  onTestFinished
}) => {
  // Image 5 matches on two canvases. Image 4 matches only on the outside canvas.
  await client.query(
    'INSERT INTO iiif.canvases_images (canvas_id,image_id) VALUES ($1,$2),($1,$3)',
    [outsideId, ids[4], ids[5]]
  )
  onTestFinished(async () => {
    await client.query(
      'DELETE FROM iiif.canvases_images WHERE canvas_id=$1 AND image_id IN ($2,$3)',
      [outsideId, ids[4], ids[5]]
    )
    await client.query(
      'DELETE FROM iiif.manifests_canvases WHERE manifest_id=$1 AND canvas_id=$2',
      [outsideId, ids[5]]
    )
  })
  await client.query(
    'INSERT INTO iiif.manifests_canvases (manifest_id,canvas_id) VALUES ($1,$2)',
    [outsideId, ids[5]]
  )

  const search = (filters: Parameters<typeof queryMaps>[3]) =>
    queryMaps(
      base,
      'https://thumbnails.example',
      db,
      { manifestDomain: 'outside.test', limit: 2, ...filters },
      { singular: false, excludeArchived: true }
    ) as Promise<ApiMap[]>
  const rows = await search({ imageServiceDomain: 'pagination.test' })
  expect(rows.map((row) => row.id?.split('/').at(-1))).toEqual([ids[5], ids[4]])
  expect(await search({ imageServiceDomain: 'outside.test' })).toEqual([])
  expect(await search({ canvasId: ids[4] })).toEqual([])
  expect(await search({ manifestId: ids[5] })).toEqual([])
  const spatialRows = await search({ intersectsWith: [52.5, 4.5] })
  const spatialIds = spatialRows.map((row) => row.id?.split('/').at(-1))
  expect(spatialIds.sort()).toEqual([ids[4], ids[5]])
  expect(await search({ intersectsWith: [0, 0] })).toEqual([])
})

test('spatial pages skip archived images before applying the limit', async () => {
  // Maps on the first three images have null scales and sort first by descending ID.
  await client.query('UPDATE iiif.images SET archived=true WHERE id=$1', [
    ids[2]
  ])
  try {
    const pages = await readPages(
      `${base}/maps?intersects=52.5,4.5&limit=2`,
      'maps:scale:v1',
      (pagination) =>
        queryMaps(
          base,
          'https://thumbnails.example',
          db,
          { intersectsWith: [52.5, 4.5], pagination },
          { singular: false, excludeArchived: true }
        ) as Promise<ApiMap[]>
    )
    expect(pages.map((page) => page.length)).toEqual([2, 2, 2, 2, 1])
    expect(pages.flat().map((row) => row.id?.split('/').at(-1))).toEqual([
      ids[1],
      ids[0],
      ids[0],
      ids[0],
      ...ids.slice(3).reverse()
    ])
  } finally {
    await client.query('UPDATE iiif.images SET archived=false WHERE id=$1', [
      ids[2]
    ])
  }
})

test.each([
  ['/maps', undefined, ids.length + 1],
  ['/organizations/pagination-0', 'pagination-0', ids.length + 1],
  ['/organizations/pagination-1', 'pagination-1', 0]
] as const)(
  'recent edits at %s respect the date and organization on every page',
  async (path, organizationSlug, expectedCount) => {
    const modifiedAfter = new Date('2026-01-01T00:00:00Z')
    const pages = await readPages(
      `${base}${path}?modifiedAfter=2026-01-01&limit=2`,
      'maps:updated:v1',
      async (pagination) => {
        const result = await queryMaps(
          base,
          'https://thumbnails.example',
          db,
          { organizationSlug, modifiedAfter, pagination },
          { singular: false, format: 'annotation', id: base }
        )
        if (!result || !('items' in result))
          throw new Error('Expected an AnnotationPage')
        return result.items
      }
    )
    // Seven in-range images plus two tied records share the first organization's domain.
    expect(pages.flat()).toHaveLength(expectedCount)
  }
)

test.each([
  [{}, 'updated_at'],
  [{ intersectsWith: [52.5, 4.5] as [number, number], maxArea: 10000 }, 'scale']
] as const)(
  'ordinary map queries use a single sort key and the requested limit',
  async (filters, column) => {
    const calls: { sql: string; params: unknown[] }[] = []
    const tracedDb = drizzle({
      client,
      relations,
      logger: {
        logQuery(sql, params) {
          calls.push({ sql, params })
        }
      }
    })
    await queryMaps(
      base,
      'https://thumbnails.example',
      tracedDb,
      { ...filters, limit: 2 },
      { singular: false }
    )
    expect(calls).toHaveLength(1)
    expect(calls[0].sql).not.toContain('cursorTimestamp')
    expect(calls[0].sql).toMatch(
      new RegExp(`order by "[^"]+"\\."${column}" desc limit \\$[0-9]+$`)
    )
    expect(calls[0].params.at(-1)).toBe(2)
  }
)

test('complete map results retain every row', async () => {
  const complete = await fetchPage(
    `${base}/maps?limit=2`,
    'maps:updated:v1',
    (pagination) =>
      queryMaps(
        base,
        'https://thumbnails.example',
        db,
        { pagination },
        { singular: false, resultScope: 'complete' }
      )
  )
  expect(complete.data).toHaveLength(ids.length + 2)
  expect(complete.next).toBeUndefined()
})
