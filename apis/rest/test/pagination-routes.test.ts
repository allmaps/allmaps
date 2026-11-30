import { Elysia } from 'elysia'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Db } from '@allmaps/db'
import { queryImages, queryMaps } from '@allmaps/api-shared/db'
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
  queryMaps: vi.fn(async (_base, _db, params, options) => {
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
  ['rest', '/images'],
  ['rest', '/canvases'],
  ['rest', '/manifests'],
  ['rest', '/maps'],
  ['rest', '/maps.geojson'],
  ['rest', '/users'],
  ['rest', '/organizations'],
  ['rest', '/organizations.geojson'],
  ['rest', '/organizations/org/images'],
  ['rest', '/organizations/org/canvases'],
  ['rest', '/organizations/org/manifests'],
  ['annotations', '/maps'],
  ['annotations', '/maps.geojson'],
  ['annotations', '/organizations/example'],
  ['annotations', '/organizations/example.geojson']
] as const

test.each(routes)(
  '%s %s exposes pagination headers without a body envelope',
  async (api, path) => {
    const { app } = setup(api)
    const response = await app.handle(
      new Request(`https://api.example${path}?limit=2`, {
        headers: { Origin: 'https://console.allmaps.org' }
      })
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(response.headers.get('X-Pagination-Returned-Count')).toBe('2')
    expect(response.headers.get('X-Pagination-Max-Pages')).toBe('100')
    expect(response.headers.get('Access-Control-Expose-Headers')).toContain(
      'Link'
    )
    expect(response.headers.get('Access-Control-Expose-Headers')).toContain(
      'X-Pagination-Page'
    )
    const body = (await response.json()) as { type?: string } | unknown[]
    expect(
      Array.isArray(body) ||
        body.type === 'FeatureCollection' ||
        body.type === 'AnnotationPage'
    ).toBe(true)
    expect(body).not.toHaveProperty('pagination')
    const next = response.headers
      .get('Link')!
      .match(/<([^>]+)>; rel="next"/)![1]
    const second = await app.handle(new Request(next))
    expect(second.status).toBe(200)
    expect(second.headers.get('X-Pagination-Page')).toBe('2')
    expect(second.headers.get('Link')).toContain('rel="prev"')
  }
)

test.each([
  [null, '5'],
  ['user', '10'],
  ['collaborator', '100'],
  ['admin', '100']
] as const)(
  'default-size requests check the %s role',
  async (role, maxPages) => {
    const { app, getSession } = setup('rest', role)
    const response = await app.handle(new Request('https://api.example/images'))
    expect(response.status).toBe(200)
    expect(response.headers.get('X-Pagination-Max-Pages')).toBe(maxPages)
    expect(response.headers.get('X-Pagination-Limit')).toBe('50')
    expect(getSession).toHaveBeenCalledWith(
      expect.objectContaining({ query: { disableCookieCache: true } })
    )
  }
)

test('only the first anonymous page is publicly cacheable', async () => {
  const { app } = setup('rest', null)
  const first = await app.handle(
    new Request('https://api.example/images?limit=2')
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
    new Request('https://api.example/images?limit=500')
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
  expect(random.headers.get('X-Pagination-Page')).toBeNull()
  expect(vi.mocked(queryImages).mock.calls.at(-1)?.[2]).not.toHaveProperty(
    'pagination'
  )
  const complete = await app.handle(
    new Request('https://api.example/images/0000000000000000/maps')
  )
  expect(complete.status).toBe(200)
  expect(complete.headers.get('X-Pagination-Page')).toBeNull()
  expect(vi.mocked(queryMaps).mock.calls.at(-1)?.[3]?.resultScope).toBe(
    'complete'
  )
})

test.each(['0', '-1', '1.5'])(
  'rejects invalid limit %s on the real route',
  async (limit) => {
    const { app } = setup()
    const response = await app.handle(
      new Request(`https://api.example/images?limit=${limit}`)
    )
    expect(response.status).toBe(400)
    expect(queryImages).not.toHaveBeenCalled()
  }
)
