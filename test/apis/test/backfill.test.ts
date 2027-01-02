import timers from 'node:timers/promises'
import { and, eq, isNull } from 'drizzle-orm'
import { expect, it, vi } from 'vitest'

import { toDbMap3 } from '@allmaps/api-shared'
import { schema, type Db } from '@allmaps/db'
import { publishThumbnails } from '@allmaps/api-shared/thumbnails'
import { fetchIiifDocument, fetchIiifResource } from '@allmaps/api-shared/db'
import { ThumbnailBackfillHosts } from '../../../tools/apis/src/thumbnail-backfill-hosts.ts'
import { backfillCommand } from '../../../tools/apis/src/backfill-cli.ts'
import {
  countCandidates,
  countThumbnailCandidates,
  enqueueYears,
  runBackfill
} from '../../../tools/apis/src/backfill.ts'
import {
  productionThumbnailBucket,
  ThumbnailBucketError
} from '../../../tools/apis/src/thumbnail-backfill.ts'
import { fixtureMap } from './fixtures/map.ts'
import { createTestContext } from './helpers/context.ts'

it('queues each eligible manifest once across pages and respects the limit', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext()
  onTestFinished(close)
  const ids = Array.from({ length: 103 }, (_, index) =>
    index.toString(16).padStart(16, '0')
  )
  await db.insert(schema.manifests).values(
    ids.map((id) => ({
      id,
      uri: 'https://maps.example/' + id,
      data: {},
      checksum: 'current'
    }))
  )
  const [missingSource, current, stale, partial] = ids
  await db
    .update(schema.manifests)
    .set({ data: null })
    .where(eq(schema.manifests.id, missingSource))
  const result = {
    kind: 'year',
    value: null,
    processorVersion: 3,
    canvasProcessorVersion: 3,
    sourceChecksum: 'current'
  }
  const canvasId = 'shared-canvas'
  await db.insert(schema.canvases).values({
    id: canvasId,
    uri: 'https://maps.example/canvas',
    width: 10,
    height: 10
  })
  await db
    .insert(schema.manifestsToCanvases)
    .values([current, partial].map((manifestId) => ({ manifestId, canvasId })))
  await db.insert(schema.derivedMetadata).values([
    { ...result, manifestId: current },
    { ...result, manifestId: stale, sourceChecksum: 'old' },
    { ...result, manifestId: partial, canvasProcessorVersion: null },
    { ...result, manifestId: partial, canvasId, value: 1745 }
  ])

  const eligible = ids.slice(2)
  expect(await countCandidates(db, 'years')).toBe(eligible.length)
  const sendBatch = vi.fn().mockResolvedValue(undefined)
  expect(await enqueueYears(db, { sendBatch }, 1)).toBe(1)
  expect(sendBatch.mock.calls[0][0]).toHaveLength(1)
  sendBatch.mockClear()
  expect(await enqueueYears(db, { sendBatch })).toBe(101)
  expect(sendBatch.mock.calls.map(([batch]) => batch.length)).toEqual([100, 1])
  expect(sendBatch.mock.calls.flatMap(([batch]) => batch)).toEqual(
    eligible.map((manifestId) => ({
      body: { type: 'metadata', kind: 'year', manifestId },
      contentType: 'json'
    }))
  )
  const partialRoot = and(
    eq(schema.derivedMetadata.manifestId, partial),
    isNull(schema.derivedMetadata.canvasId)
  )
  for (const versions of [
    { processorVersion: 3, canvasProcessorVersion: 2 },
    { processorVersion: 2, canvasProcessorVersion: 3 }
  ]) {
    await db.update(schema.derivedMetadata).set(versions).where(partialRoot)
    expect(await countCandidates(db, 'years')).toBe(101)
  }
  await db
    .update(schema.derivedMetadata)
    .set({ processorVersion: 4, canvasProcessorVersion: 4 })
    .where(partialRoot)
  expect(await countCandidates(db, 'years')).toBe(100)
})

it('selects active map images with or without saved info and excludes current thumbnails', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext({ seed: 'map' })
  onTestFinished(close)
  const [image] = await db.select({ id: schema.images.id }).from(schema.images)
  await db.insert(schema.images).values({
    id: '0000000000000001',
    uri: 'https://maps.example/unused',
    data: {}
  })
  const processRound = vi.fn()
  expect(await countThumbnailCandidates(db)).toEqual({
    eligible: 1,
    ready: 1,
    missingInfo: 0
  })
  await db
    .update(schema.images)
    .set({ data: null })
    .where(eq(schema.images.id, image.id))
  await db
    .update(schema.maps)
    .set({ geoMask: null })
    .where(eq(schema.maps.imageId, image.id))
  expect(await countThumbnailCandidates(db)).toEqual({
    eligible: 1,
    ready: 0,
    missingInfo: 1
  })
  await db
    .update(schema.maps)
    .set({ archived: true })
    .where(eq(schema.maps.imageId, image.id))
  expect(await runBackfill(db, 'thumbnails', processRound)).toBe(0)
  await db
    .update(schema.maps)
    .set({ archived: false })
    .where(eq(schema.maps.imageId, image.id))
  expect(await countCandidates(db, 'thumbnails')).toBe(1)
  expect(await runBackfill(db, 'thumbnails', processRound)).toBe(1)
  expect(processRound).toHaveBeenCalledExactlyOnceWith([image.id])
  await db
    .update(schema.images)
    .set({ checksum: 'current' })
    .where(eq(schema.images.id, image.id))
  const record = {
    imageId: image.id,
    kind: 'thumbnails',
    sourceChecksum: 'current',
    processorVersion: 0
  }
  await db.insert(schema.derivedMetadata).values(record)
  expect(await countCandidates(db, 'thumbnails')).toBe(1)
  await db
    .update(schema.derivedMetadata)
    .set({ processorVersion: 1 })
    .where(eq(schema.derivedMetadata.imageId, image.id))
  expect(await runBackfill(db, 'thumbnails', processRound)).toBe(0)
  expect(processRound).toHaveBeenCalledTimes(1)
})

async function insertThumbnailPages(db: Db) {
  // The shared host has two images on the first page and one on the next.
  const hosts = [
    'shared.example',
    'SHARED.example:8443',
    ...Array.from({ length: 98 }, (_, index) => `host-${index}.example`),
    'shared.example',
    'beyond-limit.example'
  ]
  const images = hosts.map((host, index) => ({
    id: index.toString(16).padStart(16, '0'),
    uri: `https://${host}/iiif/${index}`,
    data: {}
  }))
  const map = await toDbMap3(fixtureMap)
  await db.insert(schema.images).values(images)
  await db.insert(schema.maps).values(
    images.map(({ id }) => ({
      id,
      imageId: id,
      checksum: id,
      imageChecksum: id,
      version: 1,
      map,
      geoMask: 'SRID=4326;POLYGON((0 0,1 0,1 1,0 0))'
    }))
  )

  return images
}

it('resumes after the last complete page and wraps on the next pass', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext()
  onTestFinished(close)
  const images = await insertThumbnailPages(db)
  const pause = vi.spyOn(timers, 'setTimeout').mockResolvedValue(undefined)
  onTestFinished(() => pause.mockRestore())
  let after: string | undefined
  const checkpoint = {
    load: vi.fn(async () => after),
    save: vi.fn(async (id?: string) => {
      after = id
    })
  }
  const processRound = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('interrupted'))
  await expect(
    runBackfill(db, 'thumbnails', processRound, Infinity, { checkpoint })
  ).rejects.toThrow('interrupted')
  expect(checkpoint.save).not.toHaveBeenCalled()

  // Finish the reordered page even when the time budget expires during it.
  expect(
    await runBackfill(db, 'thumbnails', processRound, Infinity, {
      checkpoint,
      deadline: 1
    })
  ).toBe(100)
  expect(after).toBe(images[99].id)
  processRound.mockClear()
  expect(
    await runBackfill(db, 'thumbnails', processRound, 1, { checkpoint })
  ).toBe(1)
  expect(processRound).toHaveBeenCalledExactlyOnceWith([images[0].id])
  expect(after).toBe(images[99].id)
  processRound.mockClear()
  expect(
    await runBackfill(db, 'thumbnails', processRound, Infinity, { checkpoint })
  ).toBe(2)
  expect(processRound).toHaveBeenCalledExactlyOnceWith([
    images[100].id,
    images[101].id
  ])
  expect(after).toBeUndefined()

  // The next pass revisits failures. An entirely deferred page still advances.
  expect(
    await runBackfill(db, 'thumbnails', processRound, Infinity, {
      checkpoint,
      defer: () => true,
      deadline: 1
    })
  ).toBe(0)
  expect(after).toBe(images[99].id)
  after = images[101].id
  expect(
    await runBackfill(db, 'thumbnails', processRound, Infinity, { checkpoint })
  ).toBe(0)
  expect(after).toBeUndefined()
})

it('paces thumbnails by hostname within and between pages', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext()
  onTestFinished(close)
  const images = await insertThumbnailPages(db)
  const processRound = vi.fn()
  const batchesBeforePause: number[] = []
  const pause = vi.spyOn(timers, 'setTimeout').mockImplementation(async () => {
    batchesBeforePause.push(processRound.mock.calls.length)
  })
  onTestFinished(() => pause.mockRestore())

  expect(await runBackfill(db, 'thumbnails', processRound, 101)).toBe(101)
  expect(batchesBeforePause).toEqual([1, 2])
  expect(pause.mock.calls).toEqual([[2000], [2000]])
  const messages = images.map(({ id }) => id)
  expect(processRound.mock.calls).toEqual([
    [[messages[0], ...messages.slice(2, 100)]],
    [[messages[1]]],
    [[messages[100]]]
  ])

  // The host blocked in the first round also has a candidate on the next page.
  const policy = new ThumbnailBackfillHosts()
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(null, { status: 429 }))
  onTestFinished(() => fetch.mockRestore())
  const visited: string[] = []
  pause.mockClear()
  const attempted = await runBackfill(
    db,
    'thumbnails',
    async (ids) => {
      visited.push(...ids)
      if (ids.includes(messages[0])) {
        await expect(
          policy.publish(async (request) => {
            await request(images[0].uri, {})
          })
        ).rejects.toThrow('HTTP 429')
      }
    },
    101,
    { defer: (host) => policy.defer(host) }
  )
  expect(attempted).toBe(100)
  expect(visited).toEqual([
    messages[0],
    ...messages.slice(2, 100),
    messages[101]
  ])
  expect(policy.summary.get('shared.example')).toMatchObject({
    reason: 'HTTP 429',
    deferred: 2
  })
  expect(pause.mock.calls).toEqual([[2000]])
})

async function missingInfoPublisher(policy: ThumbnailBackfillHosts) {
  const { db, close } = await createTestContext({ seed: 'map' })
  const [image] = await db
    .update(schema.images)
    .set({ data: null, checksum: null })
    .returning()
  return {
    close,
    host: new URL(image.uri).hostname,
    publish: () =>
      policy.publish((publisherFetch) =>
        publishThumbnails(
          db,
          { put: vi.fn() },
          {
            publisherFetch,
            decodeJpeg: vi.fn(),
            encodeThumbnails: vi.fn()
          },
          image.id
        )
      )
  }
}

it('counts failures per image across metadata and pixels and resets after recovery', async ({
  onTestFinished
}) => {
  const policy = new ThumbnailBackfillHosts()
  const publisher = await missingInfoPublisher(policy)
  onTestFinished(publisher.close)
  const host = publisher.host
  const url = 'https://' + host + '/iiif/map'
  const fetch = vi.spyOn(globalThis, 'fetch')
  onTestFinished(() => fetch.mockRestore())
  const attempt = (status: number, body: string) => {
    fetch
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(new Response(body, { status }))
    return policy.publish(async (request) => {
      await fetchIiifDocument(
        url + '/info.json',
        'image',
        [host],
        undefined,
        request
      )
      await fetchIiifResource(
        url + '/pixels.jpg',
        undefined,
        undefined,
        request
      )
    })
  }
  await expect(attempt(403, 'Forbidden')).rejects.toThrow()
  await expect(attempt(503, 'Unavailable')).rejects.toThrow()
  expect(await attempt(200, 'pixels')).toBe(true)
  await expect(attempt(503, 'Unavailable')).rejects.toThrow()
  await expect(attempt(404, 'Missing')).rejects.toThrow()
  for (const body of [
    'malformed JSON',
    '<html>Unavailable</html>',
    '<html>Unavailable</html>'
  ]) {
    fetch.mockResolvedValueOnce(new Response(body))
    await expect(publisher.publish()).rejects.toThrow()
  }
  expect(policy.defer(host)).toBe(false)
  const timeout = new DOMException('Timed out', 'TimeoutError')
  fetch.mockRejectedValueOnce(timeout)
  await expect(
    policy.publish(async (request) => {
      await fetchIiifResource(
        url,
        undefined,
        AbortSignal.abort(timeout),
        request
      )
    })
  ).rejects.toThrow()
  expect(policy.summary.get(host)?.reason).toBe('publisher timeout')
  expect(policy.defer(host)).toBe(true)
  expect(new ThumbnailBackfillHosts().defer(host)).toBe(false)
})

it.for([200, 403])(
  'skips a CAPTCHA on HTTP %i and guards redirects before contacting that host again',
  async (status, { onTestFinished }) => {
    const policy = new ThumbnailBackfillHosts()
    const fetch = vi.spyOn(globalThis, 'fetch')
    onTestFinished(() => fetch.mockRestore())
    const publisher = await missingInfoPublisher(policy)
    onTestFinished(publisher.close)
    const target = 'https://' + publisher.host + '/challenge'
    fetch.mockResolvedValueOnce(
      new Response('<html><div class="g-recaptcha"></div></html>', { status })
    )
    await expect(publisher.publish()).rejects.toThrow()
    fetch.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location: target } })
    )
    expect(
      await policy.publish(async (request) => {
        await fetchIiifResource(
          'https://library.example/image.jpg',
          undefined,
          undefined,
          request
        )
      })
    ).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(policy.summary.get(publisher.host)).toMatchObject({
      reason: 'publisher challenge',
      deferred: 1
    })
    expect(policy.defer('library.example')).toBe(false)
  }
)

it('rejects thumbnail backfills on dev before connecting to the database or queue', async () => {
  await expect(
    backfillCommand().parseAsync(['thumbnails', '--env', 'dev'], {
      from: 'user'
    })
  ).rejects.toThrow('require --env production')
})

it('respects disabled thumbnail generation in production', async ({
  onTestFinished
}) => {
  vi.stubEnv('THUMBNAILS_ENABLED', 'false')
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  await expect(
    backfillCommand().parseAsync(['thumbnails', '--env', 'production'], {
      from: 'user'
    })
  ).rejects.toThrow('Thumbnail generation is disabled')
})

const bucket = productionThumbnailBucket({
  CLOUDFLARE_ACCOUNT_ID: 'account',
  R2_ACCESS_KEY_ID: 'test-key',
  R2_SECRET_ACCESS_KEY: 'test-secret'
})
const key = 'image/256.webp'
const bytes = new Uint8Array([1, 2, 3])
const metadata = {
  httpMetadata: {
    contentType: 'image/webp',
    cacheControl: 'public, max-age=3600'
  }
}

it('signs R2 uploads and fails fast on denied access', async ({
  onTestFinished
}) => {
  const put = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(null))
    .mockResolvedValue(new Response(null, { status: 403 }))
  onTestFinished(() => put.mockRestore())
  await bucket.put(key, bytes, metadata)
  const request = put.mock.calls[0][0] as Request
  expect(request.url).toBe(
    'https://account.r2.cloudflarestorage.com/allmaps-thumbnails/' + key
  )
  expect(request.method).toBe('PUT')
  expect(request.headers.get('authorization')).toMatch(
    /^AWS4-HMAC-SHA256 Credential=test-key\/\d{8}\/auto\/s3\/aws4_request,/
  )
  expect(request.headers.get('content-type')).toBe('image/webp')
  expect(request.headers.get('cache-control')).toBe('public, max-age=3600')
  expect(new Uint8Array(await request.arrayBuffer())).toEqual(bytes)
  await expect(bucket.put(key, bytes, metadata)).rejects.toBeInstanceOf(
    ThumbnailBucketError
  )
  expect(put).toHaveBeenCalledTimes(2)
})

it('retries transient R2 failures with backoff and fresh signed requests', async ({
  onTestFinished
}) => {
  const pause = vi.spyOn(timers, 'setTimeout').mockResolvedValue(undefined)
  const put = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockRejectedValueOnce(new DOMException('Upload timed out', 'TimeoutError'))
    .mockResolvedValueOnce(new Response(null))
    .mockImplementation(async () => new Response(null, { status: 500 }))
  onTestFinished(() => {
    pause.mockRestore()
    put.mockRestore()
  })
  await bucket.put(key, bytes, metadata)
  expect(pause.mock.calls).toEqual([[1000], [2000]])
  for (const [request] of put.mock.calls) {
    expect(new Uint8Array(await (request as Request).arrayBuffer())).toEqual(
      bytes
    )
  }
  const rejected = expect(bucket.put(key, bytes, metadata)).rejects
  await rejected.toThrow('HTTP 500')
  await rejected.not.toBeInstanceOf(ThumbnailBucketError)
  expect(put).toHaveBeenCalledTimes(6)
})

it('reads, clears and validates the R2 checkpoint', async ({
  onTestFinished
}) => {
  const id = '0123456789abcdef'
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null))
    .mockResolvedValueOnce(new Response(id))
    .mockResolvedValueOnce(new Response(null))
    .mockResolvedValueOnce(new Response(''))
    .mockResolvedValueOnce(new Response('invalid'))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
  onTestFinished(() => fetch.mockRestore())
  const { checkpoint } = bucket
  expect(await checkpoint.load()).toBeUndefined()
  await checkpoint.save(id)
  const saved = fetch.mock.calls[1][0] as Request
  expect(saved.method).toBe('PUT')
  expect(saved.url).toMatch(/allmaps-thumbnails\/_backfill\/after.txt$/)
  expect(await saved.text()).toBe(id)
  expect(await checkpoint.load()).toBe(id)
  await checkpoint.save()
  expect(await (fetch.mock.calls[3][0] as Request).text()).toBe('')
  expect(await checkpoint.load()).toBeUndefined()
  await expect(checkpoint.load()).rejects.toThrow(
    'Invalid thumbnail backfill checkpoint'
  )
  await expect(checkpoint.load()).rejects.toThrow('HTTP 403')
})

it('rotates a scheduled scan and resumes on both sides of the boundary', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext()
  onTestFinished(close)
  const images = await insertThumbnailPages(db)
  const pause = vi.spyOn(timers, 'setTimeout').mockResolvedValue(undefined)
  onTestFinished(() => pause.mockRestore())
  let saved: string | undefined
  const checkpoint = {
    load: async () => saved,
    save: async (cursor?: string) => {
      saved = cursor
    }
  }
  const visited: string[] = []
  const scan = (startAfter: string) =>
    runBackfill(
      db,
      'thumbnails',
      async (ids) => {
        visited.push(...ids)
      },
      Infinity,
      { checkpoint, startAfter, deadline: 1 }
    )
  expect(await scan(images[100].id)).toBe(1)
  expect(visited).toEqual([images[101].id])
  expect(await scan(images[50].id)).toBe(100)
  expect(await scan(images[50].id)).toBe(1)
  expect(saved).toBeUndefined()
  expect(visited.sort()).toEqual(images.map((image) => image.id))
})

it('separates forbidden images from outages and retries after progressive pauses', async ({
  onTestFinished
}) => {
  const policy = new ThumbnailBackfillHosts()
  const host = 'iiif.example'
  const fetch = vi.spyOn(globalThis, 'fetch')
  let now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
  onTestFinished(() => {
    fetch.mockRestore()
    clock.mockRestore()
  })
  async function attempt(status: number, headers?: HeadersInit) {
    fetch.mockResolvedValueOnce(new Response(null, { status, headers }))
    const result = policy.publish(async (request) => {
      await request('https://' + host + '/image', {})
    })
    if (status === 200) expect(await result).toBe(true)
    else await expect(result).rejects.toThrow('HTTP ' + status)
  }
  for (const status of [403, 403, 503, 200]) await attempt(status)
  expect(policy.defer(host)).toBe(false)
  for (let i = 0; i < 8; i++) await attempt(403)
  expect(policy.defer(host)).toBe(true)
  now += 5 * 60000
  await attempt(200)
  for (let i = 0; i < 3; i++) await attempt(503)
  for (const minutes of [5, 15, 60]) {
    now += minutes * 60000 - 1
    expect(policy.defer(host)).toBe(true)
    now++
    expect(policy.defer(host)).toBe(false)
    await attempt(503)
  }
  now += 86400000
  expect(policy.defer(host)).toBe(true)
  expect(policy.summary.get(host)).toEqual({
    reason: 'HTTP 503',
    completed: 2,
    failed: 17,
    deferred: 5
  })
})

it('honors Retry-After for rate limits', async ({ onTestFinished }) => {
  const policy = new ThumbnailBackfillHosts()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { 'Retry-After': '900' } })
    )
  onTestFinished(() => {
    fetch.mockRestore()
    clock.mockRestore()
  })
  await expect(
    policy.publish(async (request) => {
      await request('https://example.org/image', {})
    })
  ).rejects.toThrow('HTTP 429')
  clock.mockReturnValue(899999)
  expect(policy.defer('example.org')).toBe(true)
  clock.mockReturnValue(900000)
  expect(policy.defer('example.org')).toBe(false)
})
