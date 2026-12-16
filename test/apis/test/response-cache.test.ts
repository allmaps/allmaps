import { describe, expect, it, vi } from 'vitest'
import { fetchWithPublicCache } from '../../../packages/api-shared/src/response-cache.ts'
import { createResponseCache } from './helpers/response-cache.ts'

function harness() {
  let time = 100000
  const cache = createResponseCache(() => time)
  const writes: Promise<unknown>[] = []
  const handle = vi.fn(async () =>
    Response.json(
      { version: handle.mock.calls.length },
      {
        headers: {
          'Cache-Control': 'public, max-age=30, s-maxage=30',
          Vary: 'Origin, Cookie, Authorization'
        }
      }
    )
  )
  const options = {
    cache,
    readLimit: { limit: vi.fn(async () => ({ success: true })) },
    iiifUrlLimit: { limit: vi.fn(async () => ({ success: true })) },
    namespace: 'rest-v1',
    waitUntil(promise: Promise<unknown>) {
      writes.push(promise)
    }
  }
  return {
    options,
    handle,
    entries: cache.entries,
    advance(seconds: number) {
      time += seconds * 1000
    },
    async read(path = '/maps?limit=10', init?: RequestInit) {
      const response = await fetchWithPublicCache(
        new Request(`https://api.example${path}`, init),
        options,
        handle
      )
      await Promise.all(writes)
      return response
    }
  }
}

describe('public Worker response cache', () => {
  it.each([
    ['public, max-age=30, s-maxage=30', 29],
    ['public, max-age=60, s-maxage=300', 299]
  ] as const)(
    'restores %s when Cloudflare raises the cached browser TTL',
    async (policy, age) => {
      const h = harness()
      h.handle.mockImplementation(async () =>
        Response.json(
          { version: 1 },
          { headers: { 'Cache-Control': policy, 'Server-Timing': 'db;dur=25' } }
        )
      )
      const first = await h.read()
      const storedHeaders = [...h.entries.values()][0].headers
      // Cloudflare can apply the zone's Browser Cache TTL to stored responses.
      storedHeaders.set(
        'Cache-Control',
        policy.replace(/max-age=\d+/, 'max-age=14400')
      )
      h.advance(age)
      const cached = await h.read()
      expect(cached.headers.get('X-Allmaps-Cache')).toBe('HIT')
      expect(cached.headers.get('Cache-Control')).toBe(policy)
      expect(cached.headers.has('Server-Timing')).toBe(false)
      expect(cached.headers.get('Age')).toBe(String(age))
      expect(cached.headers.get('Date')).toBe(storedHeaders.get('Date'))
      expect(cached.headers.has('X-Allmaps-Cache-Policy')).toBe(false)
      expect(first.headers.has('X-Allmaps-Cache-Policy')).toBe(false)
      expect(await cached.text()).toBe(await first.text())
      expect(h.handle).toHaveBeenCalledTimes(1)
      h.advance(1)
      expect((await h.read()).headers.get('X-Allmaps-Cache')).toBe('MISS')
    }
  )

  it('refreshes entries without an original cache policy', async () => {
    const h = harness()
    await h.read()
    const storedHeaders = [...h.entries.values()][0].headers
    storedHeaders.delete('X-Allmaps-Cache-Policy')
    storedHeaders.set('Cache-Control', 'public, max-age=14400, s-maxage=30')
    const response = await h.read()
    expect(response.headers.get('X-Allmaps-Cache')).toBe('MISS')
    expect(response.headers.get('Cache-Control')).toBe(
      'public, max-age=30, s-maxage=30'
    )
    expect(h.handle).toHaveBeenCalledTimes(2)
    expect((await h.read()).headers.get('X-Allmaps-Cache')).toBe('HIT')
  })

  it('separates spatial filters, limits, versions, formats, origins, hosts and API namespaces', async () => {
    const h = harness()
    for (const path of [
      '/maps?limit=10',
      '/maps?limit=20',
      '/maps?intersects=1,2',
      '/maps?intersects=2,1',
      '/maps/a',
      '/maps/a@b',
      '/maps/a.geojson'
    ]) {
      expect((await h.read(path)).headers.get('X-Allmaps-Cache')).toBe('MISS')
    }
    await h.read('/maps?limit=10', {
      headers: { Origin: 'https://viewer.example' }
    })
    await h.read('/maps?limit=10', {
      headers: { Origin: 'https://here.example' }
    })
    await h.read('/maps?limit=10', {
      headers: { Accept: 'application/geo+json' }
    })
    for (const [url, namespace] of [
      ['https://other.example/maps?limit=10', 'rest-v1'],
      ['https://api.example/maps?limit=10', 'annotations-v1']
    ]) {
      expect(
        (
          await fetchWithPublicCache(
            new Request(url),
            { ...h.options, namespace },
            h.handle
          )
        ).headers.get('X-Allmaps-Cache')
      ).toBe('MISS')
    }
    expect(h.handle).toHaveBeenCalledTimes(12)
  })

  it('separates every supported representation header on cache hits', async () => {
    const h = harness()
    h.handle.mockImplementation(
      async () =>
        new Response(String(h.handle.mock.calls.length), {
          headers: {
            'Cache-Control': 'public, s-maxage=30',
            Vary: 'Origin, Accept, Accept-Encoding'
          }
        })
    )
    const representations: Record<string, string>[] = [
      {},
      { Origin: 'https://viewer.example' },
      { Accept: 'application/geo+json' },
      { 'Accept-Encoding': 'gzip' },
      { 'Accept-Encoding': 'br' },
      { 'Accept-Encoding': 'identity' }
    ]
    for (const [index, headers] of representations.entries()) {
      const response = await h.read(undefined, { headers })
      expect(response.headers.get('X-Allmaps-Cache')).toBe('MISS')
      expect(await response.text()).toBe(String(index + 1))
    }
    for (const [index, headers] of representations.entries()) {
      const response = await h.read(undefined, { headers })
      expect(response.headers.get('X-Allmaps-Cache')).toBe('HIT')
      expect(await response.text()).toBe(String(index + 1))
    }
    expect(h.handle).toHaveBeenCalledTimes(representations.length)
  })

  it.each<Record<string, string>>([
    { Cookie: 'session=secret' },
    { Authorization: 'Bearer secret' },
    { Range: 'bytes=0-20' },
    { 'If-None-Match': 'abc' },
    { 'Cache-Control': 'no-cache' }
  ])('bypasses a populated cache for request headers %j', async (headers) => {
    const h = harness()
    await h.read()
    expect(
      (await h.read(undefined, { headers })).headers.get('X-Allmaps-Cache')
    ).toBe('BYPASS')
    expect(h.handle).toHaveBeenCalledTimes(2)
    expect(h.entries.size).toBe(1)
  })

  it.each(['POST', 'HEAD'])('never caches %s', async (method) => {
    const h = harness()
    expect(
      (await h.read(undefined, { method })).headers.get('X-Allmaps-Cache')
    ).toBe('BYPASS')
    expect(h.entries.size).toBe(0)
  })

  it.each(['/login/github', '/maps/random', '/lists/a'])(
    'excludes %s even if a handler accidentally returns public headers',
    async (path) => {
      const h = harness()
      expect((await h.read(path)).headers.get('X-Allmaps-Cache')).toBe('BYPASS')
      expect(h.entries.size).toBe(0)
    }
  )

  it.each<{ status: number; headers: Record<string, string> }>([
    { status: 206, headers: {} },
    { status: 200, headers: { 'Set-Cookie': 'session=secret' } },
    { status: 200, headers: { Vary: 'X-Unknown' } },
    {
      status: 200,
      headers: { 'Cache-Control': 'public, s-maxage=30, private="foo"' }
    },
    { status: 200, headers: { 'Cache-Control': 'public, s-maxage=0' } }
  ])('does not store unsuitable response %j', async ({ status, headers }) => {
    const h = harness()
    h.handle.mockImplementation(
      async () =>
        new Response('data', {
          status,
          headers: { 'Cache-Control': 'public, s-maxage=30', ...headers }
        })
    )
    expect((await h.read()).headers.get('X-Allmaps-Cache')).toBe('BYPASS')
    expect(h.entries.size).toBe(0)
  })

  it('fails open when cache lookup or storage fails', async () => {
    const h = harness()
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.options.cache.match = async () => {
      throw new Error('unavailable')
    }
    h.options.cache.put = async () => {
      throw new Error('unavailable')
    }
    const response = await h.read()
    expect(response.status).toBe(200)
    expect(h.handle).toHaveBeenCalledTimes(1)
    warning.mockRestore()
  })
})

describe('Worker rate limits', () => {
  const headers = { 'CF-Connecting-IP': '192.0.2.1' }
  const lookup = '/?url=https%3A%2F%2Fexample.org%2Fmanifest'

  it('rejects excess IIIF resolutions before the handler, including credentialed requests', async () => {
    const h = harness()
    h.options.iiifUrlLimit.limit.mockResolvedValueOnce({ success: false })
    const response = await h.read(lookup, {
      headers: { ...headers, Origin: 'https://viewer.example', Cookie: 'a=b' }
    })
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('60')
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://viewer.example'
    )
    expect(response.headers.get('Access-Control-Expose-Headers')).toBe(
      'Retry-After'
    )
    expect(h.options.iiifUrlLimit.limit).toHaveBeenCalledWith({
      key: '192.0.2.1'
    })
    expect(h.options.readLimit.limit).not.toHaveBeenCalled()
    expect(h.handle).not.toHaveBeenCalled()
    expect(h.entries.size).toBe(0)
    expect((await h.read(lookup, { headers })).status).toBe(200)
  })

  it('monitors misses and bypasses without blocking or counting cache hits', async () => {
    const h = harness()
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.options.readLimit.limit.mockResolvedValue({ success: false })
    const first = await h.read('/maps', { headers })
    expect(first.status).toBe(200)
    expect(first.headers.get('X-Allmaps-Cache')).toBe('MISS')
    const hit = await h.read('/maps', { headers })
    expect(hit.headers.get('X-Allmaps-Cache')).toBe('HIT')
    expect(h.options.readLimit.limit).toHaveBeenCalledTimes(1)
    expect((await h.read('/maps/random', { headers })).status).toBe(200)
    expect(h.options.readLimit.limit).toHaveBeenCalledTimes(2)
    expect(warning).toHaveBeenCalledWith('Uncached API read threshold exceeded')
    warning.mockRestore()
  })

  it('only uses the separate URL limit on Annotations root lookups', async () => {
    const h = harness()
    await h.read('/', { headers })
    await h.read('/?url=', { headers })
    await h.read('/maps' + lookup, { headers })
    h.options.iiifUrlLimit.limit.mockResolvedValueOnce({ success: false })
    const response = await h.read('/?url=&%75rl=example', {
      method: 'HEAD',
      headers
    })
    expect(response.status).toBe(429)
    expect(response.body).toBeNull()
    expect(h.options.readLimit.limit).toHaveBeenCalledTimes(3)
    expect(h.options.iiifUrlLimit.limit).toHaveBeenCalledTimes(1)
  })

  it('monitors the REST root even when it has a URL parameter', async () => {
    const h = harness()
    const { cache, namespace, readLimit, waitUntil } = h.options
    const response = await fetchWithPublicCache(
      new Request(`https://api.example${lookup}`, { headers }),
      { cache, namespace, readLimit, waitUntil },
      h.handle
    )
    expect(response.status).toBe(200)
    expect(readLimit.limit).toHaveBeenCalledTimes(1)
  })

  it('skips auth, internal routes, writes, preflights and requests without Cloudflare IPs', async () => {
    const h = harness()
    for (const path of [
      '/auth/session',
      '/login/github',
      '/logout',
      '/internal/iiif'
    ]) {
      await h.read(path, { headers })
    }
    await h.read(lookup, { method: 'POST', headers })
    await h.read(lookup, { method: 'OPTIONS', headers })
    await h.read(lookup, { headers: { 'X-Forwarded-For': '192.0.2.1' } })
    expect(h.options.readLimit.limit).not.toHaveBeenCalled()
    expect(h.options.iiifUrlLimit.limit).not.toHaveBeenCalled()
  })

  it('keeps serving requests if the rate limiter fails', async () => {
    const h = harness()
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.options.iiifUrlLimit.limit.mockRejectedValueOnce(new Error('unavailable'))
    expect((await h.read(lookup, { headers })).status).toBe(200)
    expect(warning).toHaveBeenCalledWith('API rate limit check failed')
    warning.mockRestore()
  })
})
