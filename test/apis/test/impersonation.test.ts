import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createElysia } from '@allmaps/api-shared/elysia'
import { createApp } from '@allmaps/api-rest'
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

  function browser(api: string, origin: string, cookiePrefix: string) {
    const env = {
      ...context.env,
      PUBLIC_REST_BASE_URL: api,
      BETTER_AUTH_URL: api,
      BETTER_AUTH_COOKIE_PREFIX: cookiePrefix,
      BETTER_AUTH_DEVICE_VERIFICATION_URL: origin + '/cli/login'
    }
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
      const { request, login, session } = browser(api, origin, prefix)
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
      expect((await request('/users')).status).toBe(401)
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

  it.each([
    ['https://api.allmaps.org', 'allmaps'],
    ['https://api.allmaps.org', 'allmaps-dev'],
    ['https://dev.api.allmaps.org', 'allmaps'],
    ['https://pr-test.preview.api.allmaps.org', 'allmaps-preview']
  ])('disables both endpoints for %s with %s cookies', async (api, prefix) => {
    const { request, login } = browser(
      api,
      'https://console.allmaps.org',
      prefix
    )
    const userId = await login('local-member')
    await login('local-admin')
    expect((await request(start, { userId })).status).toBe(404)
    expect((await request(stop, {})).status).toBe(404)
  })
})
