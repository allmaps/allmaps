export type HttpOptions = {
  fetchFn?: typeof fetch
  sleep?: (milliseconds: number) => Promise<void>
}

export class HttpError extends Error {
  status: number
  retryAfter?: number

  constructor(status: number, message: string, retryAfter?: number) {
    super(message)
    this.status = status
    this.retryAfter = retryAfter
  }
}

export function httpUrl(value: string) {
  const url = new URL(value)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new Error('Expected an HTTP(S) URL without embedded credentials')
  }
  return url.href
}

function retryAfterMilliseconds(value: string | null) {
  if (!value) return undefined
  const seconds = Number(value)
  const milliseconds = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(value) - Date.now()
  return Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : undefined
}

export async function requestText(
  url: string,
  init: RequestInit = {},
  options: HttpOptions = {}
): Promise<string | undefined> {
  const token = new Headers(init.headers)
    .get('Authorization')
    ?.replace(/^Bearer /, '')
  const fetchFn = options.fetchFn ?? fetch
  const sleep =
    options.sleep ??
    ((milliseconds) =>
      new Promise((resolve) => setTimeout(resolve, milliseconds)))

  for (let attempt = 0; ; attempt++) {
    let response: Response
    let text: string
    try {
      response = await fetchFn(url, {
        ...init,
        // A supplied session must never follow a redirect to another host.
        redirect: token ? 'error' : 'follow',
        signal: AbortSignal.timeout(120_000)
      })
      text = await response.text()
    } catch (error) {
      if (attempt >= 3) {
        if (token) throw new Error(`Could not reach ${url}`, { cause: error })
        throw error
      }
      await sleep(1000 * 2 ** attempt)
      continue
    }

    if (!response.ok) {
      // Redact before truncating so a long error cannot expose part of the token.
      const detail = (
        token ? text.replaceAll(token, '[redacted]') : text
      ).slice(0, 1000)
      const error = new HttpError(
        response.status,
        `HTTP ${response.status} from ${url}: ${detail}`,
        retryAfterMilliseconds(response.headers.get('Retry-After'))
      )
      if (attempt >= 3 || (response.status !== 429 && response.status < 500)) {
        throw error
      }
      await sleep(Math.max(1000 * 2 ** attempt, error.retryAfter ?? 0))
      continue
    }

    if (init.method === 'POST' && response.status === 202 && !text)
      return undefined
    return text
  }
}

export async function requestJson(
  url: string,
  init: RequestInit = {},
  options: HttpOptions = {}
): Promise<unknown> {
  const text = await requestText(url, init, options)
  if (text === undefined) return
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`Invalid JSON from ${url}`)
  }
}
