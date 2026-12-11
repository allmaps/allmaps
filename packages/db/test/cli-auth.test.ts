import { createHmac } from 'node:crypto'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { anonymous, admin } from 'better-auth/plugins'
import {
  createCliAuthOptions,
  cliSessionMaximumAge,
  limitCliSessionExpiry
} from '../src/cli-auth.js'

const secret = 'allmaps-test-secret-at-least-thirty-two-characters'
const origin = 'https://console.allmaps.test'
const api = 'https://api.allmaps.test'
afterEach(() => vi.useRealTimers())

async function setup(deviceAuthorizationEnabled = true) {
  const database: Record<string, Record<string, unknown>[]> = {
    user: [],
    session: [],
    deviceCode: [],
    account: [],
    verification: []
  }
  const options = createCliAuthOptions(
    deviceAuthorizationEnabled ? `${origin}/cli/login` : undefined
  )
  const auth = betterAuth({
    ...options,
    session: {
      ...options.session,
      cookieCache: { enabled: true, maxAge: 300 }
    },
    secret,
    baseURL: api,
    basePath: '/auth',
    database: memoryAdapter(database),
    trustedOrigins: [origin],
    socialProviders: {
      github: { clientId: 'test-client', clientSecret: 'test-secret' }
    },
    plugins: [...options.plugins, anonymous(), admin()],
    rateLimit: { enabled: false },
    logger: { disabled: true }
  })
  const context = await auth.$context
  const user = await context.internalAdapter.createUser(
    {
      name: 'Test User',
      email: 'user@example.org',
      emailVerified: true
    },
    { method: 'admin' }
  )
  const browserSession = await context.internalAdapter.createSession(user.id)
  const request = async (
    path: string,
    body?: unknown,
    token?: string,
    transport: 'bearer' | 'cookie' = 'bearer'
  ) => {
    const response = await auth.handler(
      new Request(`${api}/auth${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          origin,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(token
            ? transport === 'cookie' ||
              path.startsWith('/device?') ||
              path === '/device/approve' ||
              path === '/device/deny'
              ? {
                  cookie: `${context.authCookies.sessionToken.name}=${encodeURIComponent(`${token}.${createHmac('sha256', secret).update(token).digest('base64')}`)}`
                }
              : { authorization: `Bearer ${token}` }
            : {})
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      })
    )
    return { status: response.status, data: await response.json() }
  }
  const code = async () => {
    expect(
      (await request('/get-session', undefined, browserSession.token)).data
    ).toMatchObject({ user: { id: user.id } })
    const result = await request('/device/code', { client_id: 'allmaps-cli' })
    expect(result.status).toBe(200)
    return result.data
  }
  const approve = async (
    device: Awaited<ReturnType<typeof code>>,
    token = browserSession.token
  ) => {
    const verified = await request(
      `/device?user_code=${device.user_code}`,
      undefined,
      token
    )
    expect(verified.status, JSON.stringify(verified.data)).toBe(200)
    expect(
      (await request('/device/approve', { userCode: device.user_code }, token))
        .status
    ).toBe(200)
  }
  const poll = (
    device: Awaited<ReturnType<typeof code>>,
    clientId = 'allmaps-cli'
  ) =>
    request('/device/token', {
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: device.device_code,
      client_id: clientId
    })
  return {
    auth,
    database,
    context,
    user,
    browserSession,
    request,
    code,
    approve,
    poll
  }
}

describe('CLI browser authorization', () => {
  test('issues a separate bearer session, consumes the code, and logout leaves the browser signed in', async () => {
    const { auth, request, code, approve, poll, browserSession } = await setup()
    const device = await code()
    expect(device.verification_uri).toBe(`${origin}/cli/login`)
    expect(device.expires_in).toBe(300)
    await approve(device)
    const result = await poll(device)
    expect(result.status).toBe(200)
    expect(result.data.access_token).not.toBe(browserSession.token)
    const session = await request(
      '/get-session',
      undefined,
      result.data.access_token
    )
    expect(session.status).toBe(200)
    expect(session.data.user.email).toBe('user@example.org')
    const apiSession = await auth.api.getSession({
      headers: new Headers({
        authorization: `Bearer ${result.data.access_token}`
      })
    })
    expect(apiSession?.user.id).toBe(session.data.user.id)
    expect(
      new Date(session.data.session.cliExpiresAt).getTime() -
        new Date(session.data.session.createdAt).getTime()
    ).toBe(cliSessionMaximumAge)
    expect((await poll(device)).status).toBe(400)
    expect(
      (await request('/sign-out', {}, result.data.access_token)).status
    ).toBe(200)
    expect(
      (await request('/get-session', undefined, result.data.access_token)).data
    ).toBeNull()
    expect(
      (await request('/get-session', undefined, browserSession.token)).data.user
        .id
    ).toBeTruthy()
  })

  test('rejects unsupported clients and anonymous approvals', async () => {
    const { context, request, code } = await setup()
    expect(
      (await request('/device/code', { client_id: 'unknown' })).status
    ).toBe(400)
    const device = await code()
    expect(
      (await request('/device/approve', { userCode: device.user_code })).status
    ).toBe(401)
    const user = await context.internalAdapter.createUser(
      {
        name: 'Anonymous',
        email: 'anon@example.org',
        emailVerified: false,
        isAnonymous: true
      },
      { method: 'anonymous' }
    )
    const session = await context.internalAdapter.createSession(user.id)
    expect(
      (
        await request(
          `/device?user_code=${device.user_code}`,
          undefined,
          session.token
        )
      ).status
    ).toBe(401)
    expect(
      (
        await request(
          '/device/approve',
          { userCode: device.user_code },
          session.token
        )
      ).status
    ).toBe(401)
  })

  test('handles pending, polling too quickly, denial, expiry, and wrong client', async () => {
    const { request, code, poll, browserSession } = await setup()
    const pending = await code()
    expect((await poll(pending)).data.error).toBe('authorization_pending')
    expect((await poll(pending)).data.error).toBe('slow_down')
    expect((await poll(pending, 'wrong')).status).toBe(400)
    const denied = await code()
    await request(
      `/device?user_code=${denied.user_code}`,
      undefined,
      browserSession.token
    )
    await request(
      '/device/deny',
      { userCode: denied.user_code },
      browserSession.token
    )
    expect((await poll(denied)).data.error).toBe('access_denied')
    const expired = await code()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 301_000)
    expect((await poll(expired)).data.error).toBe('expired_token')
  })

  test('a different account cannot approve a claimed request', async () => {
    const { context, request, code, browserSession } = await setup()
    const device = await code()
    await request(
      `/device?user_code=${device.user_code}`,
      undefined,
      browserSession.token
    )
    const user = await context.internalAdapter.createUser(
      {
        name: 'Other',
        email: 'other@example.org',
        emailVerified: true
      },
      { method: 'admin' }
    )
    const other = await context.internalAdapter.createSession(user.id)
    expect(
      (
        await request(
          '/device/approve',
          { userCode: device.user_code },
          other.token
        )
      ).status
    ).toBe(403)
  })

  test('a renewed CLI cookie cannot authorize another CLI login', async () => {
    const {
      auth,
      context,
      database,
      request,
      code,
      approve,
      poll,
      browserSession
    } = await setup()
    const device = await code()
    await approve(device)
    const result = await poll(device)
    expect(result.status).toBe(200)

    // Renewal exposes a signed cookie even when authenticated with a CLI token.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 2 * 86400_000)
    const renewed = await auth.handler(
      new Request(`${api}/auth/get-session`, {
        headers: { authorization: `Bearer ${result.data.access_token}` }
      })
    )
    expect(renewed.status).toBe(200)
    const signedToken = renewed.headers.get('set-auth-token')
    expect(signedToken).toBeTruthy()
    const cookie = `${context.authCookies.sessionToken.name}=${signedToken}`
    const nextDevice = await code()
    const verifyPath = `/device?user_code=${nextDevice.user_code}`
    const verify = await auth.handler(
      new Request(`${api}/auth${verifyPath}`, { headers: { cookie, origin } })
    )
    expect(verify.status).toBe(403)
    expect(database.deviceCode[0].userId).toBeNull()

    // Even a request already claimed by the same user needs browser approval.
    expect(
      (await request(verifyPath, undefined, browserSession.token)).status
    ).toBe(200)
    for (const decision of ['approve', 'deny']) {
      const response = await auth.handler(
        new Request(`${api}/auth/device/${decision}`, {
          method: 'POST',
          headers: { cookie, origin, 'content-type': 'application/json' },
          body: JSON.stringify({ userCode: nextDevice.user_code })
        })
      )
      expect(response.status).toBe(403)
    }
    expect(database.deviceCode[0].status).toBe('pending')
    expect(database.session).toHaveLength(2)

    await approve(nextDevice)
    expect((await poll(nextDevice)).status).toBe(200)
  })

  test.each(['bearer', 'cookie'] as const)(
    'CLI %s credentials cannot retrieve browser or provider credentials',
    async (transport) => {
      const { context, user, browserSession, request, code, approve, poll } =
        await setup()
      const device = await code()
      await approve(device)
      const result = await poll(device)
      expect(result.status).toBe(200)
      const token = result.data.access_token
      const account = await context.internalAdapter.createAccount({
        userId: user.id,
        providerId: 'github',
        accountId: 'test-github-account',
        accessToken: 'test-provider-access-token',
        refreshToken: 'test-provider-refresh-token',
        scope: 'read:user,user:email'
      })

      expect(
        (await request('/list-sessions', undefined, token, transport)).status
      ).toBe(403)
      for (const path of ['/get-access-token', '/refresh-token']) {
        const response = await request(
          path,
          { accountId: account.id },
          token,
          transport
        )
        expect(response.status).toBe(403)
        expect(JSON.stringify(response.data)).not.toContain('test-provider-')
      }

      // Browser session management and provider access remain available.
      const browserSessions = await request(
        '/list-sessions',
        undefined,
        browserSession.token,
        'cookie'
      )
      expect(browserSessions.status).toBe(200)
      expect(browserSessions.data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ token: browserSession.token })
        ])
      )
      const provider = await request(
        '/get-access-token',
        { accountId: account.id },
        browserSession.token,
        'cookie'
      )
      expect(provider.status).toBe(200)
      expect(provider.data.accessToken).toBe('test-provider-access-token')
      expect(
        (await request('/get-session', undefined, token)).data.user.id
      ).toBe(user.id)
      expect((await request('/sign-out', {}, token)).status).toBe(200)
    }
  )

  test.each(['bearer', 'cookie'] as const)(
    'admin CLI %s credentials cannot obtain other sessions',
    async (transport) => {
      const { context, user, browserSession, request, code, approve, poll } =
        await setup()
      await context.internalAdapter.updateUser(user.id, { role: 'admin' })
      const otherUser = await context.internalAdapter.createUser(
        {
          name: 'Other User',
          email: 'other@example.org',
          emailVerified: true
        },
        { method: 'admin' }
      )
      const otherSession = await context.internalAdapter.createSession(
        otherUser.id
      )
      const device = await code()
      await approve(device)
      const result = await poll(device)
      expect(result.status).toBe(200)
      for (const path of [
        '/admin/list-user-sessions',
        '/admin/impersonate-user'
      ]) {
        const response = await request(
          path,
          { userId: otherUser.id },
          result.data.access_token,
          transport
        )
        expect(response.status).toBe(403)
        expect(JSON.stringify(response.data)).not.toContain(otherSession.token)
        const browser = await request(
          path,
          { userId: otherUser.id },
          browserSession.token,
          'cookie'
        )
        expect(browser.status).toBe(200)
      }
    }
  )

  test('a revoked CLI session cannot use cached cookies to retrieve credentials', async () => {
    const { auth, context, code, approve, poll } = await setup()
    const device = await code()
    await approve(device)
    const result = await poll(device)
    const token = result.data.access_token
    const response = await auth.handler(
      new Request(`${api}/auth/get-session`, {
        headers: { authorization: `Bearer ${token}` }
      })
    )
    expect(response.status).toBe(200)
    const cachedCookies = response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0])
    expect(
      cachedCookies.some((cookie) =>
        cookie.startsWith(`${context.authCookies.sessionData.name}=`)
      )
    ).toBe(true)
    const signedToken = encodeURIComponent(
      `${token}.${createHmac('sha256', secret).update(token).digest('base64')}`
    )
    const cookie = [
      `${context.authCookies.sessionToken.name}=${signedToken}`,
      ...cachedCookies
    ].join('; ')
    await context.internalAdapter.deleteSession(token)
    const denied = await auth.handler(
      new Request(`${api}/auth/list-sessions`, { headers: { cookie, origin } })
    )
    expect(denied.status).toBe(401)
  })

  test('existing CLI sessions stay restricted when device login is disabled', async () => {
    const { database, browserSession, request } = await setup(false)
    // Model a CLI session issued before the verification URL was removed.
    database.session[0].cliExpiresAt = new Date(
      Date.now() + cliSessionMaximumAge
    )
    expect(
      (
        await request(
          '/list-sessions',
          undefined,
          browserSession.token,
          'cookie'
        )
      ).status
    ).toBe(403)
  })

  test('rolling renewal cannot extend a CLI session past 30 days', async () => {
    const { database, request, code, approve, poll } = await setup()
    const device = await code()
    await approve(device)
    const result = await poll(device)
    const session = database.session.find(
      (value) => value.token === result.data.access_token
    )!
    const created = new Date(session.createdAt as Date).getTime()
    // Simulate regular use through day 25, then renew on day 29.
    session.expiresAt = new Date(created + 30 * 86400_000)
    session.updatedAt = new Date(created + 25 * 86400_000)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(created + 29 * 86400_000)
    const renewed = await request(
      '/get-session',
      undefined,
      result.data.access_token
    )
    expect(renewed.status).toBe(200)
    expect(new Date(renewed.data.session.expiresAt).getTime()).toBe(
      created + cliSessionMaximumAge
    )
    vi.setSystemTime(created + cliSessionMaximumAge + 1000)
    expect(
      (await request('/get-session', undefined, result.data.access_token)).data
    ).toBeNull()
  })

  test('unused CLI sessions expire after seven days', async () => {
    const { request, code, approve, poll } = await setup()
    const device = await code()
    await approve(device)
    const result = await poll(device)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 8 * 86400_000)
    expect(
      (await request('/get-session', undefined, result.data.access_token)).data
    ).toBeNull()
  })

  test('cleans up expired requests when another login starts', async () => {
    const { database, request, code } = await setup()
    await code()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 301_000)
    expect(
      (await request('/device/code', { client_id: 'allmaps-cli' })).status
    ).toBe(200)
    expect(database.deviceCode).toHaveLength(1)
  })

  test('browser sessions keep their existing expiry behavior', () => {
    const expiresAt = new Date('2030-01-01')
    expect(limitCliSessionExpiry(expiresAt, null)).toBe(expiresAt)
    expect(() => limitCliSessionExpiry(expiresAt, 'invalid')).toThrow(
      'Invalid CLI session expiry'
    )
  })
})
