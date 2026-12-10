import timers from 'node:timers/promises'
import { and, eq, isNull } from 'drizzle-orm'
import { expect, it, vi } from 'vitest'

import { toDbMap3 } from '@allmaps/api-shared'
import { schema } from '@allmaps/db'
import { backfillCommand } from '../../../tools/apis/src/backfill-cli.ts'
import {
  countCandidates,
  countThumbnailCandidates,
  enqueueYears,
  runBackfill
} from '../../../tools/apis/src/backfill.ts'
import {
  productionThumbnailBucket,
  ThumbnailUploadError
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

it('paces thumbnails by hostname within and between pages', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext()
  onTestFinished(close)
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
})

it('rejects thumbnail backfills on dev before connecting to the database or queue', async () => {
  await expect(
    backfillCommand().parseAsync(['thumbnails', '--env', 'dev'], {
      from: 'user'
    })
  ).rejects.toThrow('require --env production')
})

it('signs R2 uploads and treats HTTP and transport errors as fatal', async ({
  onTestFinished
}) => {
  const timeout = new DOMException('Upload timed out', 'TimeoutError')
  const put = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(null))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockRejectedValueOnce(timeout)
  onTestFinished(() => put.mockRestore())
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
  await expect(bucket.put(key, bytes, metadata)).rejects.toThrow(
    new ThumbnailUploadError('Could not upload image/256.webp to R2 (HTTP 403)')
  )
  const rejected = expect(bucket.put(key, bytes, metadata)).rejects
  await rejected.toBeInstanceOf(ThumbnailUploadError)
  await rejected.toMatchObject({ cause: timeout })
})
