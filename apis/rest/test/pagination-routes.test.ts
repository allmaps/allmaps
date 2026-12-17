import { Elysia } from 'elysia'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Db } from '@allmaps/db'
import {
  listOrganizationsWithUsers,
  queryUsers,
  queryImages,
  queryMaps,
  queryOrganizationIdsByUserId
} from '@allmaps/api-shared/db'
import type { Pagination } from '@allmaps/api-shared'
import { createApp as createRestApp } from '../src/app.js'
import { createApp as createAnnotationsApp } from '../../annotations/src/app.js'
import { createTestAuth, env, sessionForRole } from './helpers.js'

const rows = Array.from({ length: 501 }, (_, index) => ({ id: String(index) }))

// These tests exercise HTTP wiring; database tests cover seeking and ordering.
async function collection(pagination?: Pagination) {
  return pagination
    ? pagination.finish(rows, ({ id }) => [id])
    : rows.slice(0, 2)
}

vi.mock('@allmaps/api-shared/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@allmaps/api-shared/db')>()),
  queryImages: vi.fn(async (_base, _db, params) =>
    collection(params.pagination)
  ),
  queryCanvases: vi.fn(async (_base, _db, params) =>
    collection(params.pagination)
  ),
  queryManifests: vi.fn(async (_base, _db, params) =>
    collection(params.pagination)
  ),
  queryMaps: vi.fn(async (_base, _thumbnailsBaseUrl, _db, params, options) => {
    const rows = await collection(params.pagination)
    return options.format === 'geojson'
      ? { type: 'FeatureCollection', features: rows }
      : options.format === 'annotation'
        ? { type: 'AnnotationPage', items: rows }
        : rows
  }),
  listOrganizations: vi.fn(async (_db, _base, options) =>
    collection(options.pagination)
  ),
  listOrganizationsWithUsers: vi.fn(async (_db, _base, options) =>
    collection(options.pagination)
  ),
  listOrganizationsWithUsersByOrganizationIds: vi.fn(
    async (_db, _base, _ids, options) => collection(options.pagination)
  ),
  queryOrganizationIdsByUserId: vi.fn(async () => []),
  queryOrganizationBySlug: vi.fn(async () => ({
    id: 'organization-id',
    plan: 'supporter'
  })),
  queryUsers: vi.fn(async (_db, _base, _limit, _include, _role, pagination) =>
    collection(pagination)
  )
}))

beforeEach(() => vi.clearAllMocks())

function setup(
  api: 'rest' | 'annotations' = 'rest',
  role: string | null = 'admin',
  currentRole = role
) {
  const { betterAuth, getSession } = createTestAuth(
    role ? sessionForRole(role) : null,
    currentRole ? sessionForRole(currentRole) : null
  )
  Object.assign(betterAuth.auth, { handler: () => new Response(null) })
  const app = new Elysia()
    .decorate('db', {} as Db)
    .decorate('env', env)
    .use(
      api === 'rest'
        ? createRestApp(env, betterAuth)
        : createAnnotationsApp(env, betterAuth)
    )
  return { app, getSession }
}

const routes = [
  ['rest', '/maps'],
  ['rest', '/maps?modifiedAfter=2026-01-01'],
  ['rest', '/users'],
  ['rest', '/users?sort=email&dir=desc'],
  ['rest', '/users?sort=role'],
  ['rest', '/users?sort=organizations&dir=desc'],
  ['rest', '/organizations?sort=domains'],
  ['rest', '/organizations?sort=members&dir=desc'],
  ['rest', '/organizations?sort=plan&dir=desc&plan=supporter'],
  ['rest', '/organizations'],
  ['rest', '/organizations/org/images?georeferenced=false'],
  ['annotations', '/maps?intersects=52,4&maxarea=1000000'],
  ['annotations', '/organizations/example'],
  ['annotations', '/organizations/example?modifiedAfter=2026-01-01']
] as const

test.each(routes)('%s %s opts into next links', async (api, path) => {
  const { app } = setup(api)
  const url = new URL(path, 'https://api.example')
  url.searchParams.set('limit', '2')
  const first = await app.handle(new Request(url))
  expect(first.status).toBe(200)
  expect(first.headers.get('Link')).toBeNull()

  url.searchParams.set('cursor', '*')
  const response = await app.handle(
    new Request(url, { headers: { Origin: 'https://console.allmaps.org' } })
  )
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  expect(response.headers.get('Access-Control-Expose-Headers')).toContain(
    'Link'
  )
  expect(await response.json()).toEqual(await first.json())
  const next = response.headers
    .get('Link')!
    .match(/^<([^>]+)>; rel="next"$/)![1]
  expect((await app.handle(new Request(next))).status).toBe(200)
})

test.each([
  ['rest', '/maps?intersects=52,4'],
  ['rest', '/maps?manifestDomain=example.org'],
  ['rest', '/images'],
  ['rest', '/canvases'],
  ['rest', '/manifests'],
  ['rest', '/maps.geojson'],
  ['rest', '/organizations.geojson'],
  ['rest', '/organizations/org/manifests'],
  ['rest', '/organizations/org/canvases'],
  ['rest', '/organizations/org/images'],
  ['rest', '/organizations/org/images?georeferenced=true'],
  ['annotations', '/maps?intersects=52,4,53,5'],
  ['annotations', '/maps?maxarea=5000'],
  ['annotations', '/maps?intersects=52,4&modifiedAfter=2026-01-01'],
  ['annotations', '/maps.geojson'],
  ['annotations', '/organizations/example.geojson']
] as const)('%s %s rejects unsupported cursor browsing', async (api, path) => {
  const { app } = setup(api)
  const url = new URL(path, 'https://api.example')
  url.searchParams.set('cursor', '*')
  const response = await app.handle(new Request(url))
  expect(response.status).toBe(400)
})

test.each([
  ['rest', '/maps'],
  ['rest', '/organizations/org/images?georeferenced=false'],
  ['annotations', '/maps?intersects=52,4&maxarea=1000000'],
  ['annotations', '/organizations/example']
] as const)(
  '%s %s skips session checks for ordinary requests',
  async (api, path) => {
    const { app, getSession } = setup(api)
    const url = new URL(path, 'https://api.example')
    expect((await app.handle(new Request(url))).status).toBe(200)
    expect(getSession).not.toHaveBeenCalled()
    url.searchParams.set('cursor', '*')
    expect((await app.handle(new Request(url))).status).toBe(200)
    expect(getSession).toHaveBeenCalledWith(
      expect.objectContaining({ query: { disableCookieCache: true } })
    )
  }
)

test('only the first anonymous page is publicly cacheable', async () => {
  const { app } = setup('rest', null)
  const first = await app.handle(
    new Request('https://api.example/maps?cursor=*&limit=2')
  )
  expect(first.headers.get('Cache-Control')).toContain('public')
  const next = first.headers.get('Link')!.match(/<([^>]+)>; rel="next"/)![1]
  const second = await app.handle(new Request(next))
  expect(second.status).toBe(200)
  expect(second.headers.get('Cache-Control')).toBe('private, no-store')
})

test('revoked elevated access cannot follow a larger page cursor', async () => {
  const elevated = setup('rest', 'collaborator')
  const response = await elevated.app.handle(
    new Request('https://api.example/maps?cursor=*&limit=500')
  )
  const next = response.headers.get('Link')!.match(/<([^>]+)>; rel="next"/)![1]
  const revoked = setup('rest', 'collaborator', 'user')
  expect((await revoked.app.handle(new Request(next))).status).toBe(403)
})

test('random and complete routes keep their existing behavior', async () => {
  const { app } = setup()
  const random = await app.handle(
    new Request('https://api.example/images/random?limit=2')
  )
  expect(random.status).toBe(200)
  expect(random.headers.get('Link')).toBeNull()
  expect(vi.mocked(queryImages).mock.calls.at(-1)?.[2]).not.toHaveProperty(
    'pagination'
  )
  const complete = await app.handle(
    new Request('https://api.example/images/0000000000000000/maps')
  )
  expect(complete.status).toBe(200)
  expect(complete.headers.get('Link')).toBeNull()
  expect(vi.mocked(queryMaps).mock.calls.at(-1)?.[4]?.resultScope).toBe(
    'complete'
  )
})

test.each(['0', '-1', '1.5'])(
  'rejects invalid limit %s on the real route',
  async (limit) => {
    const { app } = setup()
    const response = await app.handle(
      new Request(`https://api.example/maps?cursor=*&limit=${limit}`)
    )
    expect(response.status).toBe(400)
    expect(queryMaps).not.toHaveBeenCalled()
  }
)

test('member counts can only order organizations with visible member lists', async () => {
  const request = (filter: string) =>
    new Request(
      'https://api.example/organizations?sort=members&cursor=*' + filter
    )
  const guest = setup('rest', null)
  expect((await guest.app.handle(request('&id=a'))).status).toBe(403)

  const member = setup('rest', 'user')
  for (const filter of ['', '&id=a&id=other', '&id=a&id=b']) {
    vi.mocked(queryOrganizationIdsByUserId).mockResolvedValueOnce(['a', 'b'])
    const response = await member.app.handle(request(filter))
    expect(response.status).toBe(filter === '&id=a&id=b' ? 200 : 403)
  }
})

test.each([
  ['/users', 'admin'],
  ['/users', 'collaborator'],
  ['/organizations', 'admin'],
  ['/organizations', 'collaborator']
] as const)(
  '%s passes %s limit=-1 through without cursor pagination',
  async (path, role) => {
    const { app } = setup('rest', role)
    const response = await app.handle(
      new Request(`https://api.example${path}?limit=-1&sort=name&dir=desc`)
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(response.headers.has('Link')).toBe(false)
    const ordering = { sort: 'name', dir: 'desc' }
    if (path === '/users') {
      expect(vi.mocked(queryUsers).mock.calls[0].slice(2)).toEqual([
        -1,
        true,
        role,
        undefined,
        ordering
      ])
    } else {
      expect(
        vi.mocked(listOrganizationsWithUsers).mock.calls[0][2]
      ).toMatchObject({
        limit: -1,
        userRole: role,
        pagination: undefined,
        ordering
      })
    }
    const invalid = await app.handle(
      new Request(`https://api.example${path}?limit=-1&cursor=*`)
    )
    expect(invalid.status).toBe(400)
  }
)

test('collaborators can browse users but cannot open another account', async () => {
  const { app } = setup('rest', 'collaborator')
  const page = await app.handle(
    new Request('https://api.example/users?cursor=*&limit=2')
  )
  expect(page.status).toBe(200)
  expect(page.headers.get('Cache-Control')).toBe('private, no-store')
  expect(vi.mocked(queryUsers).mock.calls[0][4]).toBe('collaborator')
  const detail = await app.handle(
    new Request('https://api.example/users/another-account')
  )
  expect(detail.status).toBe(401)
})

test.each([null, 'user'])(
  'role %s cannot request unlimited directories',
  async (role) => {
    const { app } = setup('rest', role)
    for (const path of ['/users', '/organizations']) {
      const response = await app.handle(
        new Request(`https://api.example${path}?limit=-1`)
      )
      expect([401, 403]).toContain(response.status)
    }
    expect(queryUsers).not.toHaveBeenCalled()
    expect(listOrganizationsWithUsers).not.toHaveBeenCalled()
  }
)

test.each(['/users', '/organizations'])(
  '%s binds the cursor to the column and direction',
  async (path) => {
    const { app } = setup()
    const first = await app.handle(
      new Request(
        `https://api.example${path}?sort=name&dir=asc&limit=2&cursor=*`
      )
    )
    const link = first.headers.get('Link')!.match(/<([^>]+)>/)![1]
    expect((await app.handle(new Request(link))).status).toBe(200)
    for (const [field, value] of [
      ['sort', 'createdAt'],
      ['dir', 'desc']
    ]) {
      const next = new URL(link)
      next.searchParams.set(field, value)
      expect((await app.handle(new Request(next))).status).toBe(400)
    }
  }
)

test.each([
  '/users?sort=plan',
  '/organizations?sort=email',
  '/users?dir=sideways',
  '/organizations?dir=sideways'
])('rejects invalid directory ordering %s', async (path) => {
  const { app } = setup()
  const response = await app.handle(
    new Request(`https://api.example${path}&cursor=*`)
  )
  expect([400, 422]).toContain(response.status)
})
