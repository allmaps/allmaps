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
  // Include case-only ties across page boundaries and names out of ID order.
  const names = [
    'Pagination Test',
    'pagination test',
    'PAGINATION TEST',
    'Zulu',
    'zulu',
    'ZULU',
    'alpha',
    'Alpha'
  ]
  for (const [i, id] of ids.entries()) {
    const uri = await seedIiifResources(id, 'pagination.test')
    await client.query(
      'INSERT INTO organizations (id,name,slug,created_at,plan) VALUES ($1,$5,$2,$3,$4)',
      [
        id,
        `pagination-${i}`,
        `2026-01-01 00:00:00.00000${i % 3}`,
        [null, 'supporter', 'contributor', 'innovator'][i % 4],
        names[i]
      ]
    )
    await client.query(
      'INSERT INTO users (id,full_name,email,created_at,role) VALUES ($1,$4,$2,$3,$5)',
      [
        id,
        `${i % 2 ? 'Pagination' : 'pagination'}-${i}@example.test`,
        `2026-01-01 00:00:00.00000${i % 3}`,
        names[i],
        [null, 'user', 'collaborator', 'admin'][i % 4]
      ]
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
  await client.query(
    `INSERT INTO members (id,organization_id,user_id,role,created_at) VALUES
      ('member-a',$1,$2,'member',now()), ('member-b',$1,$3,'member',now())`,
    [ids[3], ids[0], ids[5]]
  )
  await client.query(
    `INSERT INTO organization_urls (organization_id,url,type) VALUES
      ($1,'second.test','domain'), ($1,'third.test','domain')`,
    [ids[5]]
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
    'organizations:directory:v2',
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
    'organizations:directory:v2',
    execute
  )
  expect(resourceIds(first.data)).toEqual([ids[6], ids[7], ids[0]])
  expect(first.data[2].users).toHaveLength(1)
  const second = await fetchPage(
    first.next!,
    'organizations:directory:v2',
    execute
  )
  expect(resourceIds(second.data)).toEqual([ids[1], ids[2], ids[3]])
})

test('users default to case-insensitive name order across page boundaries', async () => {
  const execute = (pagination: Pagination) =>
    queryUsers(db, base, undefined, true, 'admin', pagination)
  const expected = await client.query<{ id: string }>(
    'SELECT id FROM users WHERE is_anonymous=false ORDER BY lower(full_name),id'
  )
  const pages = await readPages(
    `${base}/users?limit=2`,
    'users:directory:v2',
    execute
  )
  expect(resourceIds(pages.flat())).toEqual(expected.rows.map((row) => row.id))
})

test('ordinary directory requests use the same name order as cursor requests', async () => {
  const expected = [6, 7, 0, 1, 2, 3, 4, 5].map((i) => ids[i])
  const organizations = await listOrganizations(db, base, {
    organizationIds: ids
  })
  const users = await queryUsers(db, base, 500, true, 'admin')
  expect(resourceIds(organizations)).toEqual(expected)
  expect(resourceIds(users).filter((id) => id && ids.includes(id))).toEqual(
    expected
  )
})

test.each(['admin', 'collaborator'] as const)(
  '%s directories can exceed the normal cap and retain memberships',
  async (userRole) => {
    await client.exec(`
    INSERT INTO organizations (id, name, slug, created_at)
    SELECT 'bulk-' || i, 'Bulk ' || i, 'bulk-' || i, now() FROM generate_series(1,501) i;
    INSERT INTO users (id, full_name, email, created_at)
    SELECT 'bulk-' || i, 'Bulk ' || i, 'bulk-' || i || '@example.test', now() FROM generate_series(1,501) i;
  `)
    try {
      const organizations = await listOrganizationsWithUsers(db, base, {
        userRole,
        limit: -1,
        ordering: { sort: 'name' }
      })
      const users = await queryUsers(db, base, -1, true, userRole)
      expect(
        organizations.filter((row) => row.name.startsWith('Bulk '))
      ).toHaveLength(501)
      expect(users.filter((row) => row.name?.startsWith('Bulk '))).toHaveLength(
        501
      )
      expect(organizations.some((row) => row.users.length > 0)).toBe(true)
      const member = users.find((user) => user.id === base + '/users/' + ids[0])
      expect(member?.organizations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            userRole: 'owner',
            organization: expect.objectContaining({
              id: base + '/organizations/' + ids[0],
              plan: null
            })
          }),
          expect.objectContaining({
            userRole: 'member',
            organization: expect.objectContaining({
              id: base + '/organizations/' + ids[3],
              plan: 'innovator'
            })
          })
        ])
      )
      expect(await queryUsers(db, base, 501, true, userRole)).toHaveLength(500)
      const filtered = await listOrganizationsWithUsers(db, base, {
        userRole,
        limit: -1,
        organizationIds: ids.slice(0, 2)
      })
      expect(resourceIds(filtered)).toEqual(ids.slice(0, 2))
    } finally {
      await client.exec(`
      DELETE FROM users WHERE id LIKE 'bulk-%';
      DELETE FROM organizations WHERE id LIKE 'bulk-%';
    `)
    }
  }
)

test('negative directory limits remain invalid outside privileged lists', async () => {
  for (const limit of [-2, 0, 1.5]) {
    await expect(queryUsers(db, base, limit, true, 'admin')).rejects.toThrow(
      'positive integer'
    )
  }
  await expect(queryUsers(db, base, -1, true, 'user')).rejects.toThrow(
    'positive integer'
  )
  await expect(
    listOrganizations(db, base, { limit: -1, userRole: 'user' })
  ).rejects.toThrow('positive integer')
  await expect(
    listOrganizations(db, base, {
      limit: -1,
      userRole: 'admin',
      ordering: null
    })
  ).rejects.toThrow('positive integer')
})

test('the GeoJSON export retains the original database name order', async () => {
  const expected = await client.query<{ name: string }>(
    'SELECT name FROM organizations WHERE id = ANY($1) ORDER BY name',
    [ids]
  )
  const rows = await listOrganizations(db, base, {
    organizationIds: ids,
    ordering: null
  })
  expect(rows.map((row) => row.name)).toEqual(
    expected.rows.map((row) => row.name)
  )
})

for (const dir of ['asc', 'desc'] as const) {
  test.each(['createdAt', 'email', 'name', 'role', 'organizations'] as const)(
    'paginates users by %s ' + dir,
    async (sort) => {
      const field = {
        createdAt: 'created_at',
        email: 'lower(email)',
        name: 'lower(full_name)',
        role: "coalesce(role, 'user')",
        organizations: '(select count(*) from members where user_id = users.id)'
      }[sort]
      const expected = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE is_anonymous=false ORDER BY ${field} ${dir}, id ${dir}`
      )
      const pages = await readPages(
        `${base}/users?limit=2&sort=${sort}&dir=${dir}`,
        'users:directory:v2',
        (pagination) =>
          queryUsers(db, base, 2, true, 'admin', pagination, { sort, dir })
      )
      expect(resourceIds(pages.flat())).toEqual(
        expected.rows.map(({ id }) => id)
      )
    }
  )
  test.each([
    'createdAt',
    'slug',
    'plan',
    'name',
    'domains',
    'members'
  ] as const)('paginates organizations by %s ' + dir, async (sort) => {
    const expected = {
      createdAt: [0, 3, 6, 1, 4, 7, 2, 5],
      slug: [0, 1, 2, 3, 4, 5, 6, 7],
      plan: [0, 4, 2, 6, 1, 5, 3, 7],
      name: [6, 7, 0, 1, 2, 3, 4, 5],
      domains: [2, 3, 4, 6, 7, 0, 1, 5],
      members: [1, 2, 4, 5, 6, 7, 0, 3]
    }[sort].map((index) => ids[index])
    const pages = await readPages(
      `${base}/organizations?limit=1&sort=${sort}&dir=${dir}`,
      'organizations:directory:v2',
      (pagination) =>
        listOrganizationsWithUsers(db, base, {
          organizationIds: ids,
          pagination,
          ordering: { sort, dir }
        })
    )
    expect(resourceIds(pages.flat())).toEqual(
      dir === 'asc' ? expected : expected.reverse()
    )
  })
}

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
