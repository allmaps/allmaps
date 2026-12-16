import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createElysia } from '@allmaps/api-shared/elysia'
import { createApp } from '@allmaps/api-rest'
import { parseRestEnv } from '@allmaps/env/rest'
import { createAuth } from '@allmaps/db/auth'
import { loginSeedUser } from '../../../tools/apis/src/local-auth.ts'
import { createTestContext, type TestContext } from './helpers/context.ts'

const local = 'http://localhost:5519'
const dev = 'https://dev.console.allmaps.org'
const start = '/auth/admin/impersonate-user'
const stop = '/auth/admin/stop-impersonating'

describe('Console impersonation', () => {
  let context: TestContext
  beforeAll(async () => {
    context = await createTestContext({ seed: 'demo' })
  })
  afterAll(async () => context?.close())

  function browser(
    api: string,
    origin: string,
    cookiePrefix: string,
    configuredOrigin?: string
  ) {
    const env = parseRestEnv({
      ...context.env,
      PUBLIC_IMPERSONATION_ORIGIN: configuredOrigin,
      PUBLIC_REST_BASE_URL: api,
      BETTER_AUTH_URL: api,
      BETTER_AUTH_COOKIE_PREFIX: cookiePrefix,
      BETTER_AUTH_DEVICE_VERIFICATION_URL: origin + '/cli/login'
    })
    const betterAuth = createAuth(env, context.db)
    const rest = createElysia<typeof env>()
      .decorate('env', env)
      .decorate('db', context.db)
      .use(createApp(env, betterAuth))
      .compile()
    const cookies = new Map<string, string>()
    function accept(response: Response) {
      for (const header of response.headers.getSetCookie()) {
        const pair = header.split(';')[0]
        const index = pair.indexOf('=')
        const name = pair.slice(0, index)
        const value = pair.slice(index + 1)
        if (value) cookies.set(name, value)
        else cookies.delete(name)
      }
      return response
    }
    const request = async (path: string, body?: object, source = origin) => {
      const response = await rest.handle(
        new Request(api + path, {
          method: body ? 'POST' : 'GET',
          headers: {
            ...(source ? { origin: source } : {}),
            ...(body ? { 'content-type': 'application/json' } : {}),
            cookie: Array.from(
              cookies,
              ([key, value]) => key + '=' + value
            ).join('; ')
          },
          body: body && JSON.stringify(body)
        })
      )
      return accept(response)
    }
    return {
      request,
      session: async () =>
        (await request('/auth/get-session?disableCookieCache=true')).json(),
      login: async (slug: string) => {
        const response = await loginSeedUser(
          betterAuth,
          context.seedCatalog!,
          slug
        )
        expect(accept(response).status).toBe(200)
        return context.seedCatalog!.users.find((user) => user.slug === slug)!.id
      }
    }
  }

  it.each([
    ['http://localhost:5499', local, 'allmaps-local-test'],
    ['https://dev.api.allmaps.org', dev, 'allmaps-dev']
  ])(
    'switches and restores the admin session on %s',
    async (api, origin, prefix) => {
      const { request, login, session } = browser(api, origin, prefix, origin)
      const userId = await login('local-member')
      expect((await request(start, { userId })).status).toBe(403)
      const adminId = await login('local-admin')
      const original = await session()
      expect((await request('/users')).status).toBe(200)
      expect((await request(start, { userId: adminId })).status).toBe(403)
      for (const source of [
        '',
        'https://console.allmaps.org',
        'https://dev.viewer.allmaps.org',
        origin === local ? dev : local
      ]) {
        expect((await request(start, { userId }, source)).status).toBe(403)
      }
      expect((await request(start, { userId })).status).toBe(200)
      const active = await session()
      expect((await request('/users')).status).toBe(403)
      expect(active).toMatchObject({
        user: { id: userId, role: 'user' },
        session: { impersonatedBy: adminId }
      })
      expect(
        Date.parse(active.session.expiresAt) -
          Date.parse(active.session.createdAt)
      ).toBeCloseTo(900000, -3)
      expect(
        (await request('/auth/device/approve', { userCode: 'ABCD1234' })).status
      ).toBe(403)
      expect((await request('/auth/list-sessions')).status).toBe(403)
      expect(
        (await request(stop, {}, 'https://console.allmaps.org')).status
      ).toBe(403)
      expect((await request(stop, {})).status).toBe(200)
      expect((await request('/users')).status).toBe(200)
      expect(await session()).toMatchObject({
        user: { id: adminId, role: 'admin' },
        session: { id: original.session.id }
      })
    }
  )

  it('respects a changed local Console port and rejects the previous origin', async () => {
    const alternate = 'http://localhost:5520'
    const { request, login } = browser(
      'http://localhost:5499',
      alternate,
      'allmaps-local-test',
      alternate
    )
    const userId = await login('local-member')
    await login('local-admin')
    expect((await request(start, { userId }, local)).status).toBe(403)
    expect((await request(start, { userId })).status).toBe(200)
    expect((await request(stop, {})).status).toBe(200)
  })

  it.each([
    ['http://localhost:5499', 'allmaps-local-test', undefined],
    ['https://dev.api.allmaps.org', 'allmaps-dev', undefined],
    ['https://dev.api.allmaps.org', 'allmaps-dev', ''],
    ['https://api.allmaps.org', 'allmaps', dev],
    ['https://api.allmaps.org', 'allmaps-dev', dev],
    ['https://dev.api.allmaps.org', 'allmaps', dev],
    ['https://pr-test.preview.api.allmaps.org', 'allmaps-preview', dev],
    [
      'https://dev.api.allmaps.org',
      'allmaps-dev',
      'https://console.allmaps.org'
    ],
    ['https://dev.api.allmaps.org', 'allmaps-dev', local]
  ])(
    'disables both endpoints for %s with %s cookies and origin %s',
    async (api, prefix, configuredOrigin) => {
      const { request, login } = browser(
        api,
        'https://console.allmaps.org',
        prefix,
        configuredOrigin
      )
      const userId = await login('local-member')
      await login('local-admin')
      expect((await request(start, { userId })).status).toBe(404)
      expect((await request(stop, {})).status).toBe(404)
    }
  )

  it.each([
    'invalid',
    dev + '/path',
    dev + '?query',
    'https://*.allmaps.org',
    'https://user@dev.console.allmaps.org'
  ])('rejects invalid origin %s', (value) => {
    expect(() =>
      parseRestEnv({ ...context.env, PUBLIC_IMPERSONATION_ORIGIN: value })
    ).toThrow('PUBLIC_IMPERSONATION_ORIGIN')
  })
})
