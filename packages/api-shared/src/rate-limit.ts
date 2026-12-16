type RateLimiter = {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

export type ApiRateLimits = {
  readLimit: RateLimiter
  iiifUrlLimit?: RateLimiter
  waitUntil: (promise: Promise<unknown>) => void
}

async function exceeded(limiter: RateLimiter, key: string) {
  try {
    const { success } = await limiter.limit({ key })
    return !success
  } catch {
    // A binding outage should not take the APIs offline.
    console.warn('API rate limit check failed')
    return false
  }
}

async function monitorRead(limiter: RateLimiter, key: string) {
  if (await exceeded(limiter, key)) {
    console.warn('Uncached API read threshold exceeded')
  }
}

export async function checkUncachedRead(
  request: Request,
  limits: ApiRateLimits
) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return
  const key = request.headers.get('CF-Connecting-IP')
  if (!key) return

  const url = new URL(request.url)
  if (/^\/(auth|login|logout|internal)(\/|$)/.test(url.pathname)) return

  if (
    !limits.iiifUrlLimit ||
    url.pathname !== '/' ||
    !url.searchParams.getAll('url').some(Boolean)
  ) {
    limits.waitUntil(monitorRead(limits.readLimit, key))
    return
  }

  if (!(await exceeded(limits.iiifUrlLimit, key))) return

  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'Retry-After': '60',
    Vary: 'Origin'
  })
  // This response returns before the Annotations CORS middleware runs.
  const origin = request.headers.get('Origin')
  if (origin) {
    headers.set('Access-Control-Allow-Origin', origin)
    headers.set('Access-Control-Allow-Credentials', 'true')
    headers.set('Access-Control-Expose-Headers', 'Retry-After')
  }
  if (request.method === 'HEAD')
    return new Response(null, { status: 429, headers })
  return Response.json(
    { status: 429, error: 'Too many IIIF URL resolutions' },
    { status: 429, headers }
  )
}
