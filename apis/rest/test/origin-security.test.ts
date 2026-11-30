import { Elysia } from 'elysia'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Db } from '@allmaps/db'
import { setUserRole, type queryMaps } from '@allmaps/api-shared/db'
import { createApp } from '../src/app.js'
import { createTestAuth, env, sessionForRole } from './helpers.js'

vi.mock('@allmaps/api-shared/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@allmaps/api-shared/db')>()),
  setUserRole: vi.fn(async (_db, id, role) => ({ id, role })),
  queryMaps: vi.fn(
    async (_base, _db, { pagination }: Parameters<typeof queryMaps>[2]) =>
      pagination?.finish([], () => []) ?? []
  )
}))

beforeEach(() => vi.clearAllMocks())

function setup(consoleBaseUrl = 'https://console.allmaps.org') {
  const restEnv = { ...env, PUBLIC_CONSOLE_BASE_URL: consoleBaseUrl }
  const { betterAuth } = createTestAuth(sessionForRole('admin'))
  Object.assign(betterAuth.auth, { handler: () => new Response(null) })
  return new Elysia()
    .decorate('db', {} as Db)
    .decorate('env', restEnv)
    .use(createApp(restEnv, betterAuth))
}

function roleRequest(origin?: string) {
  return new Request('https://api.example/users/target/role', {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      cookie: 'better-auth.session_token=admin',
      ...(origin ? { origin } : {})
    },
    body: JSON.stringify({ role: 'collaborator' })
  })
}

test.each(['https://evil.allmaps.org', 'https://latest.allmaps.org'])(
  'rejects a credentialed role change from %s',
  async (origin) => {
    const response = await setup().handle(roleRequest(origin))
    expect(response.status).toBe(403)
    expect(setUserRole).not.toHaveBeenCalled()
  }
)

test('allows a credentialed map query from Latest to use the signed-in limit', async () => {
  const origin = 'https://latest.allmaps.org'
  const response = await setup().handle(
    new Request('https://api.example/maps?limit=250', {
      headers: { origin, cookie: 'better-auth.session_token=admin' }
    })
  )
  expect(response.status).toBe(200)
  expect(response.headers.get('access-control-allow-origin')).toBe(origin)
  expect(response.headers.get('access-control-allow-credentials')).toBe('true')
  expect(response.headers.get('x-pagination-limit')).toBe('250')
  expect(response.headers.get('cache-control')).toBe('private, no-store')
})

test.each([
  ['https://latest.allmaps.org', '/maps', 'GET', 'true'],
  ['https://latest.allmaps.org', '/maps', 'POST', null],
  ['https://latest.allmaps.org', '/users', 'GET', null],
  ['https://other.allmaps.org', '/maps', 'GET', null]
] as const)(
  'scopes credentialed preflights from %s to %s (%s)',
  async (origin, path, method, credentials) => {
    const response = await setup().handle(
      new Request(`https://api.example${path}`, {
        method: 'OPTIONS',
        headers: { origin, 'access-control-request-method': method }
      })
    )
    expect(response.headers.get('access-control-allow-origin')).toBe(origin)
    expect(response.headers.get('access-control-allow-credentials')).toBe(
      credentials
    )
  }
)

test.each(['https://api.example', 'https://console.allmaps.org', undefined])(
  'allows a role change from trusted or server-side origin %s',
  async (origin) => {
    const response = await setup().handle(roleRequest(origin))
    expect(response.status).toBe(200)
    expect(setUserRole).toHaveBeenCalledOnce()
  }
)

test('public CORS remains available but untrusted origins cannot use credentials', async () => {
  const app = setup()
  for (const [origin, credentials] of [
    ['https://evil.allmaps.org', null],
    ['https://console.allmaps.org', 'true']
  ] as const) {
    const response = await app.handle(
      new Request('https://api.example/users/target/role', {
        method: 'OPTIONS',
        headers: {
          origin,
          'access-control-request-method': 'PATCH',
          'access-control-request-headers': 'content-type'
        }
      })
    )
    expect(response.headers.get('access-control-allow-origin')).toBe(origin)
    expect(response.headers.get('access-control-allow-credentials')).toBe(
      credentials
    )
  }
})

test('rejects a cross-site browser mutation without an Origin header', async () => {
  const request = roleRequest()
  request.headers.set('sec-fetch-site', 'cross-site')
  const response = await setup().handle(request)
  expect(response.status).toBe(403)
  expect(setUserRole).not.toHaveBeenCalled()
})

test('uses the exact origin of the configured Console URL', async () => {
  const app = setup('https://console.example/app')
  const alternate = await app.handle(roleRequest('https://console.example'))
  expect(alternate.status).toBe(200)
  expect(alternate.headers.get('access-control-allow-credentials')).toBe('true')

  const production = await app.handle(
    roleRequest('https://console.allmaps.org')
  )
  expect(production.status).toBe(403)
  expect(setUserRole).toHaveBeenCalledOnce()
})
