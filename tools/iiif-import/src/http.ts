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

export const accepted = Symbol('accepted')

export async function requestJson(
  url: string,
  init: RequestInit = {},
  options: HttpOptions = {}
): Promise<unknown> {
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
        redirect: init.headers ? 'error' : 'follow',
        signal: AbortSignal.timeout(120_000)
      })
      text = await response.text()
    } catch (error) {
      if (attempt >= 3) throw error
      await sleep(1000 * 2 ** attempt)
      continue
    }

    if (!response.ok) {
      const error = new HttpError(
        response.status,
        `HTTP ${response.status} from ${url}: ${text.slice(0, 1000)}`,
        retryAfterMilliseconds(response.headers.get('Retry-After'))
      )
      if (attempt >= 3 || (response.status !== 429 && response.status < 500)) {
        throw error
      }
      await sleep(Math.max(1000 * 2 ** attempt, error.retryAfter ?? 0))
      continue
    }

    if (response.status === 202 && init.method === 'POST') return accepted

    try {
      return JSON.parse(text)
    } catch {
      throw new Error(`Invalid JSON from ${url}`)
    }
  }
}
