import { setTimeout as delay } from 'node:timers/promises'
import open from 'open'
import { z } from 'zod'

export const defaultApiUrl = 'https://api.allmaps.org'
const clientId = 'allmaps-cli'
const requestTimeout = 15_000

export function normalizeApiUrl(value: string) {
  const url = new URL(value)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      'Use an HTTPS API URL without credentials, query, or fragment (HTTP is allowed for localhost).'
    )
  }
  return url.href.replace(/\/+$/, '')
}

const sessionSchema = z.object({
  user: z.object({
    id: z.string().min(1),
    name: z.string().optional(),
    email: z.string().optional(),
    slug: z.string().nullable().optional(),
    isAnonymous: z.boolean().nullable().optional()
  }),
  session: z.object({
    expiresAt: z.string().datetime({ offset: true }),
    cliExpiresAt: z.string().datetime({ offset: true }).nullable().optional()
  })
})
export type LoginSession = z.infer<typeof sessionSchema>

const deviceSchema = z.object({
  device_code: z.string().min(1),
  user_code: z.string().min(1),
  verification_uri: z.string().url(),
  verification_uri_complete: z.string().url(),
  expires_in: z.number().int().positive(),
  interval: z.number().int().positive()
})
const tokenSchema = z.object({
  access_token: z
    .string()
    .min(1)
    .regex(/^[^\s]+$/),
  token_type: z.literal('Bearer')
})
const errorSchema = z.object({ error: z.string() })

export type CredentialStore = {
  read(apiUrl: string): Promise<string | null>
  write(apiUrl: string, token: string): Promise<void>
  remove(apiUrl: string): Promise<void>
}

/** Resolve the native dependency only when authentication is actually used. */
export function createCredentialStore(): CredentialStore {
  async function entry(apiUrl: string) {
    const { AsyncEntry } = await import('@napi-rs/keyring')
    return new AsyncEntry('org.allmaps.cli', apiUrl, {
      linux: { store: 'secret-service' }
    })
  }
  const unavailable = () =>
    new Error(
      'Could not access the OS credential store. Unlock your keychain; on Linux, enable a Secret Service provider such as GNOME Keyring or KWallet.'
    )
  return {
    async read(apiUrl) {
      try {
        return await (await entry(apiUrl)).getPassword()
      } catch {
        throw unavailable()
      }
    },
    async write(apiUrl, token) {
      try {
        await (await entry(apiUrl)).setPassword(token)
      } catch {
        throw unavailable()
      }
    },
    async remove(apiUrl) {
      try {
        await (await entry(apiUrl)).deleteCredential()
      } catch {
        throw unavailable()
      }
    }
  }
}

export type AuthDependencies = {
  store?: CredentialStore
  fetchFn?: typeof fetch
  openBrowser?: (url: string) => Promise<unknown>
  sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>
  now?: () => number
  log?: (message: string) => void
  signal?: AbortSignal
}

export function createCliAuth(
  apiUrl: string,
  dependencies: AuthDependencies = {}
) {
  apiUrl = normalizeApiUrl(apiUrl)
  const store = dependencies.store ?? createCredentialStore()
  const fetchFn = dependencies.fetchFn ?? fetch
  const openBrowser = dependencies.openBrowser ?? open
  const sleep =
    dependencies.sleep ??
    ((milliseconds, signal) => delay(milliseconds, undefined, { signal }))
  const now = dependencies.now ?? Date.now
  const log = dependencies.log ?? console.error
  const signal = dependencies.signal

  async function request(
    path: string,
    options: { token?: string; body?: unknown; signal?: AbortSignal } = {}
  ) {
    const signals = [AbortSignal.timeout(requestTimeout)]
    if (options.signal) signals.push(options.signal)
    else if (signal) signals.push(signal)
    let response: Response
    try {
      response = await fetchFn(`${apiUrl}/auth${path}`, {
        method: options.body === undefined ? 'GET' : 'POST',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          ...(options.body === undefined
            ? {}
            : { 'Content-Type': 'application/json' }),
          ...(options.token ? { Authorization: `Bearer ${options.token}` } : {})
        },
        ...(options.body === undefined
          ? {}
          : { body: JSON.stringify(options.body) }),
        signal: AbortSignal.any(signals)
      })
    } catch {
      if (signal?.aborted) throw new Error('Login cancelled.')
      throw new Error(
        `Could not reach ${apiUrl}. Check your connection and try again.`
      )
    }
    let data: unknown
    try {
      data = await response.json()
    } catch {
      throw new Error(
        `The API returned an invalid response (HTTP ${response.status}).`
      )
    }
    return { response, data }
  }

  async function getSession(token: string): Promise<LoginSession | null> {
    const { response, data } = await request('/get-session', { token })
    if (response.status === 401 || (response.ok && data === null)) return null
    if (!response.ok)
      throw new Error(`Could not verify login (HTTP ${response.status}).`)
    const parsed = sessionSchema.safeParse(data)
    if (!parsed.success) throw new Error('The API returned an invalid session.')
    if (parsed.data.user.isAnonymous) return null
    return parsed.data
  }

  async function revoke(token: string, cleanup = false) {
    const { response } = await request('/sign-out', {
      token,
      body: {},
      // Cleanup must still be possible after the login command is interrupted.
      ...(cleanup ? { signal: AbortSignal.timeout(requestTimeout) } : {})
    })
    if (!response.ok && response.status !== 401) {
      throw new Error(
        `Could not revoke the CLI session (HTTP ${response.status}).`
      )
    }
  }

  async function savedSession() {
    const token = await store.read(apiUrl)
    if (!token) return null
    const session = await getSession(token)
    if (session) return { token, session }
    await store.remove(apiUrl)
    return null
  }

  async function requireSavedSession() {
    const saved = await savedSession()
    if (!saved)
      throw new Error('You are not signed in. Run allmaps login first.')
    return saved
  }

  return {
    async sessionToken() {
      return (await requireSavedSession()).token
    },
    async login(browser = true) {
      const existing = await savedSession()
      if (existing) return existing.session
      const { response, data } = await request('/device/code', {
        body: { client_id: clientId }
      })
      if (!response.ok) {
        if (response.status === 404)
          throw new Error('This API does not support CLI login yet.')
        throw new Error(`Could not start CLI login (HTTP ${response.status}).`)
      }
      const parsed = deviceSchema.safeParse(data)
      if (!parsed.success)
        throw new Error('The API returned an invalid login request.')
      const device = parsed.data
      const verification = new URL(device.verification_uri_complete)
      // Validate browser destinations too; never open file: or other local schemes.
      normalizeApiUrl(device.verification_uri)
      normalizeApiUrl(`${verification.origin}${verification.pathname}`)
      if (
        verification.username ||
        verification.password ||
        verification.hash ||
        verification.origin !== new URL(device.verification_uri).origin
      ) {
        throw new Error('The API returned an invalid verification URL.')
      }
      const deadline = now() + Math.min(device.expires_in, 300) * 1000
      const pollingSignal = AbortSignal.any([
        AbortSignal.timeout(Math.min(device.expires_in, 300) * 1000),
        ...(signal ? [signal] : [])
      ])
      let interval = device.interval * 1000
      log(`Open ${device.verification_uri_complete}`)
      log(`Confirm code ${device.user_code} in Allmaps Console.`)
      if (browser) {
        try {
          await openBrowser(device.verification_uri_complete)
        } catch {
          log('Could not open your browser. Open the URL above to continue.')
        }
      }
      log('Waiting for browser approval…')
      while (now() < deadline) {
        try {
          await sleep(Math.min(interval, deadline - now()), pollingSignal)
        } catch {
          if (signal?.aborted) throw new Error('Login cancelled.')
          break
        }
        if (now() >= deadline) break
        const { response: tokenResponse, data: tokenData } = await request(
          '/device/token',
          {
            body: {
              client_id: clientId,
              device_code: device.device_code,
              grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
            },
            signal: pollingSignal
          }
        )
        if (tokenResponse.ok) {
          const parsedToken = tokenSchema.safeParse(tokenData)
          if (!parsedToken.success)
            throw new Error('The API returned an invalid login token.')
          const token = parsedToken.data.access_token
          try {
            const session = await getSession(token)
            if (!session)
              throw new Error(
                'The API did not create a signed-in session. Run allmaps login again.'
              )
            signal?.throwIfAborted()
            await store.write(apiUrl, token)
            return session
          } catch (error) {
            try {
              await revoke(token, true)
            } catch {
              log(
                'Could not revoke the new CLI session. It will expire automatically.'
              )
            }
            throw error
          }
        }
        const failure = errorSchema.safeParse(tokenData)
        switch (failure.success ? failure.data.error : undefined) {
          case 'authorization_pending':
            continue
          case 'slow_down':
            interval += 5000
            continue
          case 'access_denied':
            throw new Error('CLI login was denied in the browser.')
          case 'expired_token':
            throw new Error('Login expired. Run allmaps login again.')
          default:
            throw new Error(
              `CLI login failed (HTTP ${tokenResponse.status}). Run allmaps login again.`
            )
        }
      }
      throw new Error('Login expired. Run allmaps login again.')
    },
    async whoami() {
      return (await requireSavedSession()).session
    },
    async logout() {
      const token = await store.read(apiUrl)
      if (!token) return
      let revoked = false
      try {
        await revoke(token)
        revoked = true
      } catch {
        /* Still remove local credentials when the API is unavailable. */
      } finally {
        await store.remove(apiUrl)
      }
      if (!revoked)
        throw new Error(
          'Local credentials removed, but the API could not revoke the session.'
        )
    }
  }
}
