import { createHmac } from 'node:crypto'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi
} from 'vitest'
import { createAuth } from '@allmaps/db/auth'
import { createElysia } from '@allmaps/api-shared/elysia'
import { createApp } from '@allmaps/api-rest'
import { parseRestEnv } from '@allmaps/env/rest'
import { createTestContext } from './helpers/context.ts'

describe('CLI login with migrated PGlite and the REST API', () => {
  let context: Awaited<ReturnType<typeof createTestContext>>
  let rest: Pick<ReturnType<typeof createApp>, 'handle'>
  let browserCookie: string
  let userId: string
  const consoleOrigin = 'http://localhost:5519'

  beforeAll(async () => {
    context = await createTestContext()
    const env = parseRestEnv({
      ...context.env,
      BETTER_AUTH_DEVICE_VERIFICATION_URL: `${consoleOrigin}/cli/login`
    })
    const betterAuth = createAuth(env, context.db)
    rest = createElysia<typeof env>()
      .decorate('env', env)
      .decorate('db', context.db)
      .use(createApp(env, betterAuth))
      .compile()
    const authContext = await betterAuth.auth.$context
    const user = await authContext.internalAdapter.createUser(
      {
        name: 'CLI Test User',
        email: 'cli@example.test',
        emailVerified: true,
        slug: 'cli-test-user'
      },
      { method: 'admin' }
    )
    userId = user.id
    const session = await authContext.internalAdapter.createSession(userId)
    const signature = createHmac('sha256', authContext.secret)
      .update(session.token)
      .digest('base64')
    browserCookie = `${authContext.authCookies.sessionToken.name}=${encodeURIComponent(`${session.token}.${signature}`)}`
  })

  afterEach(() => vi.useRealTimers())
  afterAll(async () => context?.close())

  async function request(
    path: string,
    body?: unknown,
    token?: string,
    browser = false
  ) {
    return rest.handle(
      new Request(`${context.env.PUBLIC_REST_BASE_URL}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(browser ? { cookie: browserCookie, origin: consoleOrigin } : {})
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      })
    )
  }

  async function grant() {
    const response = await request('/auth/device/code', {
      client_id: 'allmaps-cli'
    })
    expect(response.status).toBe(200)
    const device = await response.json()
    expect(device.verification_uri).toBe(`${consoleOrigin}/cli/login`)
    expect(
      (
        await request(
          `/auth/device?user_code=${device.user_code}`,
          undefined,
          undefined,
          true
        )
      ).status
    ).toBe(200)
    expect(
      (
        await request(
          '/auth/device/approve',
          { userCode: device.user_code },
          undefined,
          true
        )
      ).status
    ).toBe(200)
    const tokenBody = {
      client_id: 'allmaps-cli',
      device_code: device.device_code,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
    }
    const tokenResponse = await request('/auth/device/token', tokenBody)
    expect(tokenResponse.status).toBe(200)
    const { access_token: token } = await tokenResponse.json()
    expect(typeof token).toBe('string')
    expect((await request('/auth/device/token', tokenBody)).status).toBe(400)
    return token as string
  }

  it('approves a real database session, preserves API permissions, and revokes only the CLI login', async () => {
    const token = await grant()
    const response = await request('/auth/get-session', undefined, token)
    expect(response.status).toBe(200)
    const session = await response.json()
    expect(session.user.id).toBe(userId)
    expect(
      new Date(session.session.cliExpiresAt).getTime() -
        new Date(session.session.createdAt).getTime()
    ).toBe(30 * 86400_000)
    expect((await request(`/users/${userId}`, undefined, token)).status).toBe(
      200
    )
    expect((await request('/users', undefined, token)).status).toBe(401)
    expect(
      (await request('/auth/list-sessions', undefined, token)).status
    ).toBe(403)
    // Supplying a browser cookie alongside a CLI bearer must not bypass the guard.
    expect(
      (await request('/auth/list-sessions', undefined, token, true)).status
    ).toBe(403)
    expect(
      (await request('/auth/list-sessions', undefined, undefined, true)).status
    ).toBe(200)
    for (const path of ['/auth/get-access-token', '/auth/refresh-token']) {
      expect(
        (await request(path, { providerId: 'github' }, token)).status
      ).toBe(403)
    }
    expect((await request('/auth/sign-out', {}, token)).status).toBe(200)
    expect(
      await (await request('/auth/get-session', undefined, token)).json()
    ).toBeNull()
    expect(
      await (
        await request('/auth/get-session', undefined, undefined, true)
      ).json()
    ).toMatchObject({ user: { id: userId } })
  })

  it('renews a CLI session within the SQL expiry constraint and expires it at 30 days', async () => {
    const token = await grant()
    const session = await (
      await request('/auth/get-session', undefined, token)
    ).json()
    const createdAt = new Date(session.session.createdAt).getTime()
    await context.client.query(
      "UPDATE sessions SET expires_at = cli_expires_at, updated_at = created_at + interval '25 days' WHERE token = $1",
      [token]
    )
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(createdAt + 29 * 86400_000)
    const renewed = await request('/auth/get-session', undefined, token)
    expect(renewed.status).toBe(200)
    expect(new Date((await renewed.json()).session.expiresAt).getTime()).toBe(
      createdAt + 30 * 86400_000
    )
    vi.setSystemTime(createdAt + 30 * 86400_000 + 1000)
    expect(
      await (await request('/auth/get-session', undefined, token)).json()
    ).toBeNull()
  })

  it('does not enable device authorization when no approval URL is configured', async () => {
    const response = await context.rest.handle(
      new Request(`${context.env.PUBLIC_REST_BASE_URL}/auth/device/code`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ client_id: 'allmaps-cli' })
      })
    )
    expect(response.status).toBe(404)
  })
})
