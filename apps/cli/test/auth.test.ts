import { describe, expect, test, vi } from 'vitest'
import { createCliAuth, normalizeApiUrl } from '../src/lib/auth.ts'
import type { CredentialStore } from '../src/lib/auth.ts'

const api = 'https://api.allmaps.test'
const token = 'secret-cli-token'
const session = {
  user: {
    id: 'user-1',
    name: 'Test User',
    email: 'user@example.org',
    isAnonymous: false
  },
  session: {
    token: 'must-not-be-output',
    expiresAt: '2030-01-01T00:00:00.000Z',
    cliExpiresAt: '2030-01-20T00:00:00.000Z'
  }
}
const device = {
  device_code: 'secret-device-code',
  user_code: 'ABCD1234',
  verification_uri: 'https://console.allmaps.test/cli/login',
  verification_uri_complete:
    'https://console.allmaps.test/cli/login?user_code=ABCD1234',
  expires_in: 300,
  interval: 5
}
function setup(initialToken?: string) {
  const credentials = new Map<string, string>(
    initialToken ? [[api, initialToken]] : []
  )
  const store: CredentialStore = {
    read: vi.fn(async (url) => credentials.get(url) ?? null),
    write: vi.fn(async (url, value) => {
      credentials.set(url, value)
    }),
    remove: vi.fn(async (url) => {
      credentials.delete(url)
    })
  }
  let clock = 0
  const fetchFn = vi.fn<typeof fetch>()
  const sleep = vi.fn(async (milliseconds: number) => {
    clock += milliseconds
  })
  const openBrowser = vi.fn(async () => {})
  const log = vi.fn()
  const dependencies = {
    store,
    fetchFn,
    sleep,
    openBrowser,
    log,
    now: () => clock
  }
  return {
    ...dependencies,
    dependencies,
    credentials,
    auth: createCliAuth(api, dependencies)
  }
}
const reply = (data: unknown, status = 200) => Response.json(data, { status })
const granted = () => reply({ access_token: token, token_type: 'Bearer' })

describe('CLI authentication', () => {
  test('browser approval saves a token only for the selected API and strips session secrets from output', async () => {
    const { auth, fetchFn, openBrowser, log, credentials } = setup()
    fetchFn
      .mockResolvedValueOnce(reply(device))
      .mockResolvedValueOnce(reply({ error: 'authorization_pending' }, 400))
      .mockResolvedValueOnce(granted())
      .mockResolvedValueOnce(reply(session))
    const result = await auth.login()
    expect(result.user.id).toBe('user-1')
    expect(JSON.stringify(result)).not.toContain('must-not-be-output')
    expect(credentials.get(api)).toBe(token)
    expect(openBrowser).toHaveBeenCalledWith(device.verification_uri_complete)
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret')
    for (const [url, options] of fetchFn.mock.calls) {
      expect(String(url).startsWith(`${api}/auth/`)).toBe(true)
      expect(options?.redirect).toBe('error')
    }
    expect(
      new Headers(fetchFn.mock.calls[3][1]?.headers).get('authorization')
    ).toBe(`Bearer ${token}`)
  })

  test('reuses a valid login without opening a browser', async () => {
    const { auth, fetchFn, openBrowser } = setup(token)
    fetchFn.mockResolvedValue(reply(session))
    await auth.login()
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(openBrowser).not.toHaveBeenCalled()
  })

  test('polls more slowly when requested and supports --no-browser', async () => {
    const { auth, fetchFn, sleep, openBrowser } = setup()
    fetchFn
      .mockResolvedValueOnce(reply(device))
      .mockResolvedValueOnce(reply({ error: 'slow_down' }, 400))
      .mockResolvedValueOnce(granted())
      .mockResolvedValueOnce(reply(session))
    await auth.login(false)
    expect(sleep.mock.calls.map(([milliseconds]) => milliseconds)).toEqual([
      5000, 10000
    ])
    expect(openBrowser).not.toHaveBeenCalled()
  })

  test('browser opening failure still allows approval using the printed URL', async () => {
    const { auth, fetchFn, openBrowser, log } = setup()
    openBrowser.mockRejectedValue(new Error('no browser'))
    fetchFn
      .mockResolvedValueOnce(reply(device))
      .mockResolvedValueOnce(granted())
      .mockResolvedValueOnce(reply(session))
    await auth.login()
    expect(log).toHaveBeenCalledWith(
      'Could not open your browser. Open the URL above to continue.'
    )
  })

  test.each(['access_denied', 'expired_token'])(
    'does not save credentials after %s',
    async (error) => {
      const { auth, fetchFn, credentials } = setup()
      fetchFn
        .mockResolvedValueOnce(reply(device))
        .mockResolvedValueOnce(reply({ error }, 400))
      await expect(auth.login()).rejects.toThrow(
        error === 'access_denied' ? 'denied' : 'expired'
      )
      expect(credentials.size).toBe(0)
    }
  )

  test('stops polling at the expiry deadline', async () => {
    const { auth, fetchFn } = setup()
    fetchFn
      .mockResolvedValueOnce(reply({ ...device, expires_in: 10 }))
      .mockImplementation(async () =>
        reply({ error: 'authorization_pending' }, 400)
      )
    await expect(auth.login()).rejects.toThrow('expired')
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  test('removes expired credentials but preserves them on network failure', async () => {
    const expired = setup(token)
    expired.fetchFn.mockResolvedValue(reply(null))
    await expect(expired.auth.whoami()).rejects.toThrow('allmaps login')
    expect(expired.credentials.size).toBe(0)
    const offline = setup(token)
    offline.fetchFn.mockRejectedValue(new Error(`network ${token}`))
    await expect(offline.auth.whoami()).rejects.toThrow('Could not reach')
    expect(offline.credentials.get(api)).toBe(token)
  })

  test('anonymous sessions do not count as signed in', async () => {
    const { auth, fetchFn } = setup(token)
    fetchFn.mockResolvedValue(
      reply({ ...session, user: { ...session.user, isAnonymous: true } })
    )
    await expect(auth.whoami()).rejects.toThrow('not signed in')
  })

  test('revokes a new session when credential storage fails', async () => {
    const { auth, fetchFn, store } = setup()
    vi.mocked(store.write).mockRejectedValue(new Error('keychain locked'))
    fetchFn
      .mockResolvedValueOnce(reply(device))
      .mockResolvedValueOnce(granted())
      .mockResolvedValueOnce(reply(session))
      .mockResolvedValueOnce(reply({ success: true }))
    await expect(auth.login()).rejects.toThrow('keychain locked')
    expect(fetchFn.mock.calls.at(-1)?.[0]).toBe(`${api}/auth/sign-out`)
  })

  test('logout revokes the session and removes local credentials, including on network failure', async () => {
    const { auth, fetchFn, credentials } = setup(token)
    fetchFn.mockResolvedValue(reply({ success: true }))
    await auth.logout()
    expect(credentials.size).toBe(0)
    const offline = setup(token)
    offline.fetchFn.mockRejectedValue(new Error('offline'))
    await expect(offline.auth.logout()).rejects.toThrow(
      'Local credentials removed, but the API could not revoke the session.'
    )
    expect(offline.credentials.size).toBe(0)
  })

  test('does not use another API target’s credentials', async () => {
    const { dependencies, fetchFn } = setup(token)
    const other = createCliAuth('https://other.allmaps.test', dependencies)
    await expect(other.whoami()).rejects.toThrow('not signed in')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  test('does not echo malformed or rejected response data', async () => {
    const { auth, fetchFn } = setup()
    fetchFn.mockResolvedValue(reply({ error: token }, 500))
    await expect(auth.login()).rejects.toThrow('HTTP 500')
    await expect(auth.login()).rejects.not.toThrow(token)
  })

  test('cancels while waiting for browser approval', async () => {
    const { dependencies, fetchFn, store } = setup()
    const controller = new AbortController()
    fetchFn.mockResolvedValue(reply(device))
    const auth = createCliAuth(api, {
      ...dependencies,
      signal: controller.signal,
      sleep: async () => {
        controller.abort()
        throw new Error('cancelled')
      }
    })
    await expect(auth.login()).rejects.toThrow('cancelled')
    expect(store.write).not.toHaveBeenCalled()
  })

  test.each([
    'http://example.org',
    'https://user:secret@example.org',
    'file:///tmp/auth',
    'https://example.org?token=secret',
    'https://example.org#secret'
  ])('rejects unsafe API target %s', (url) => {
    expect(() => normalizeApiUrl(url)).toThrow()
  })

  test('normalizes API targets and allows local development', () => {
    expect(normalizeApiUrl('https://api.allmaps.org/')).toBe(
      'https://api.allmaps.org'
    )
    expect(normalizeApiUrl('http://localhost:5499')).toBe(
      'http://localhost:5499'
    )
  })
})
