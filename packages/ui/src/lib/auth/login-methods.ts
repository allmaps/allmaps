import type { LoginMethod } from '@allmaps/types'

export const loginMethodLoaderKey = Symbol('loginMethodLoader')

export async function fetchLoginMethods(
  apiBaseUrl: string,
  returnTo: string,
  signal: AbortSignal,
  fetchFn = fetch
): Promise<LoginMethod[]> {
  const endpoint = new URL(apiBaseUrl, returnTo)
  const response = await fetchFn(endpoint, { credentials: 'omit', signal })
  if (!response.ok) throw new Error('Could not load login methods.')

  const { loginMethods, loginProviders, login, emailOtpEnabled } =
    await response.json()
  // Accept older REST responses while the app and API deploy independently.
  const legacy = loginMethods === undefined
  const entries: unknown = legacy
    ? (loginProviders ?? (login ? [{ provider: 'github', url: login }] : []))
    : loginMethods
  if (!Array.isArray(entries)) throw new Error('Invalid login methods.')

  const methods: LoginMethod[] = []
  for (const entry of entries) {
    if (!legacy && entry?.type === 'email-otp') {
      methods.push({ type: 'email-otp' })
      continue
    }
    if (!legacy && entry?.type !== 'oauth') continue
    if (typeof entry?.provider !== 'string' || typeof entry.url !== 'string') {
      throw new Error('Invalid login method.')
    }
    const url = new URL(entry.url, endpoint)
    if (!['https:', 'http:'].includes(url.protocol)) {
      throw new Error('Invalid login URL.')
    }
    url.searchParams.set('returnTo', returnTo)
    methods.push({ type: 'oauth', provider: entry.provider, url: url.href })
  }
  if (legacy && emailOtpEnabled === true) methods.push({ type: 'email-otp' })
  return methods
}
