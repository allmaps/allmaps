import sharp from 'sharp'
import { expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { schema } from '@allmaps/db'
import { missingThumbnails } from '@allmaps/api-shared/db'
import { generateChecksum, generateId } from '../../../packages/id/src/index.ts'
import { importResource } from '../../../workers/iiif-processing/src/import-resource.ts'
import { Image } from '@allmaps/iiif-parser'
import { createThumbnailPublisher } from '../../../apis/live/src/thumbnail-publisher.ts'
import AllmapsShareDB from '../../../apis/live/src/sharedb/sharedb.ts'
import { storeImage } from '../../../packages/api-shared/src/queries/iiif.ts'
import { createTestContext } from '../test/helpers/context.ts'
import { fixtureMap } from '../test/fixtures/map.ts'
import {
  publishThumbnails,
  renderThumbnails
} from '../../../workers/iiif-processing/src/thumbnails.ts'
import { thumbnailSource } from '../../../workers/iiif-processing/src/thumbnail-source.ts'

it('skips an image without saved metadata until its IIIF import completes', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext({ seed: 'map' })
  onTestFinished(close)
  const uri = fixtureMap.resource.id
  const imageId = await generateId(uri)
  const source = (await db.query.images.findFirst({ where: { id: imageId } }))!
    .data
  // Live can persist the map and its image URI before the IIIF import.
  await db
    .update(schema.images)
    .set({ data: null, embedded: true })
    .where(eq(schema.images.id, imageId))
  const fetchSource = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json(source))
  onTestFinished(() => fetchSource.mockRestore())
  const input = vi.fn()
  const put = vi.fn()
  const bindings = {
    IMAGES: { input },
    THUMBNAILS: { put }
  } as unknown as Parameters<typeof publishThumbnails>[1]

  expect(await missingThumbnails(db, 'image', imageId)).toEqual([])
  await publishThumbnails(db, bindings, imageId)
  expect(fetchSource).not.toHaveBeenCalled()
  expect(input).not.toHaveBeenCalled()
  expect(put).not.toHaveBeenCalled()

  await importResource(db, {
    type: 'import',
    resourceType: 'image',
    url: uri + '/info.json',
    expectedId: imageId,
    checksum: await generateChecksum(source)
  })
  expect(fetchSource).toHaveBeenCalledTimes(1)
  expect(await missingThumbnails(db, 'image', imageId)).toEqual([
    { id: imageId }
  ])
})

it('retries partial R2 writes before marking a georeferenced image ready', async ({
  onTestFinished
}) => {
  const { db, close, rest, env } = await createTestContext({ seed: 'map' })
  onTestFinished(close)
  const imageId = await generateId(fixtureMap.resource.id)
  const image = () => db.query.images.findFirst({ where: { id: imageId } })
  const source = (await image())!.data as Record<string, unknown>
  await storeImage(db, source)
  const fetchFn = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response('fixture image'))
  const put = vi
    .fn()
    .mockResolvedValue({})
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(new Error('R2 unavailable'))
  const transform = vi.fn(() => ({
    output: async () => ({ response: () => new Response('webp') })
  }))
  const bindings = {
    IMAGES: { input: () => ({ transform }) },
    THUMBNAILS: { put }
  } as unknown as Parameters<typeof publishThumbnails>[1]
  try {
    await expect(publishThumbnails(db, bindings, imageId)).rejects.toThrow(
      'R2 unavailable'
    )
    expect((await image())?.thumbnailUpdatedAt).toBeNull()
    expect(put).toHaveBeenCalledTimes(2)
    put.mockClear()
    transform.mockClear()
    fetchFn.mockClear()
    await Promise.all([
      publishThumbnails(db, bindings, imageId),
      publishThumbnails(db, bindings, imageId)
    ])
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(transform).toHaveBeenCalledTimes(3)
    expect(put.mock.calls.map(([key]) => key)).toEqual(
      [256, 512, 1024].map((size) => `${imageId}/${size}.webp`)
    )
    for (const [index, size] of [256, 512, 1024].entries()) {
      expect(transform).toHaveBeenNthCalledWith(index + 1, {
        width: size,
        height: size,
        fit: 'scale-down'
      })
    }
    for (const [, body] of put.mock.calls) {
      expect(body).toBeInstanceOf(ArrayBuffer)
      expect(new TextDecoder().decode(body)).toBe('webp')
    }
    const ready = (await image())!.thumbnailUpdatedAt
    expect(ready).toBeInstanceOf(Date)
    const response = await rest.handle(
      new Request(`${env.PUBLIC_REST_BASE_URL}/images/${imageId}`)
    )
    expect(await response.json()).toMatchObject({
      thumbnailUpdatedAt: ready!.toISOString()
    })
    await publishThumbnails(db, bindings, imageId)
    expect(put).toHaveBeenCalledTimes(3)
    await storeImage(db, source)
    expect((await image())!.thumbnailUpdatedAt).toEqual(ready)
    await storeImage(db, { ...source, width: 1200 })
    expect((await image())!.thumbnailUpdatedAt).toBeNull()
    fetchFn.mockImplementationOnce(async () => {
      await storeImage(db, { ...source, width: 1400 })
      return new Response('stale fixture image')
    })
    // PGlite has one connection. Exercise the renderer directly to interleave a source edit.
    await expect(renderThumbnails(db, bindings, imageId)).rejects.toThrow(
      'Image changed'
    )
    expect(put).toHaveBeenCalledTimes(3)
    expect((await image())!.thumbnailUpdatedAt).toBeNull()
  } finally {
    fetchFn.mockRestore()
  }
})

it('checks tile budgets before requesting tiles and uses a coarser level when it fits', async ({
  onTestFinished
}) => {
  const info = (scaleFactors: number[]) =>
    Image.parse({
      id: 'https://tiles.example/map',
      type: 'ImageService3',
      profile: 'level0',
      protocol: 'http://iiif.io/api/image',
      width: 16384,
      height: 16384,
      tiles: [{ width: 64, scaleFactors }]
    })
  const tileImage = (background: string) =>
    sharp({ create: { width: 64, height: 64, channels: 3, background } })
      .jpeg()
      .toBuffer()
  const blue = await tileImage('blue')
  const red = await tileImage('red')
  const fetchFn = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(
      async (url) =>
        new Response(
          new Uint8Array(String(url).includes('/14336,14336,') ? red : blue)
        )
    )
  onTestFinished(() => fetchFn.mockRestore())
  const oversized = info([16])
  const grid = vi.spyOn(oversized, 'getImageRequest')
  const tile = vi.spyOn(oversized, 'getTileImageRequest')
  await expect(thumbnailSource(oversized)).rejects.toThrow(
    'no bounded thumbnail'
  )
  expect(grid).not.toHaveBeenCalled()
  expect(tile).not.toHaveBeenCalled()
  expect(fetchFn).not.toHaveBeenCalled()
  const sheet = await thumbnailSource(info([16, 32]))
  const bytes = Buffer.from(await sheet.blob.arrayBuffer())
  expect(await sharp(bytes).metadata()).toMatchObject({
    width: 512,
    height: 512,
    format: 'png'
  })
  const lastTile = await sharp(bytes)
    .extract({ left: 500, top: 500, width: 1, height: 1 })
    .raw()
    .toBuffer()
  expect(lastTile[0]).toBeGreaterThan(240)
  expect(lastTile[2]).toBeLessThan(10)
  expect(fetchFn).toHaveBeenCalledTimes(64)
})

it('queues thumbnails after a georeferenced edit commits and recovers on a later edit', async () => {
  const sendBatch = vi
    .fn()
    .mockRejectedValueOnce(new Error('queue unavailable'))
    .mockResolvedValue(undefined)
  const { db, close, rest, env } = await createTestContext({
    seed: 'map',
    processingQueue: { sendBatch }
  })
  const post = (imageId: string, authorization?: string) =>
    rest.handle(
      new Request(
        `${env.PUBLIC_REST_BASE_URL}/internal/thumbnails/${imageId}`,
        {
          method: 'POST',
          headers: authorization ? { Authorization: authorization } : {}
        }
      )
    )
  const transport = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation((input, init) => rest.handle(new Request(input, init)))
  const live = new AllmapsShareDB(
    { db },
    createThumbnailPublisher({ ...env, THUMBNAILS_ENABLED: true })
  )
  try {
    const imageId = await generateId(fixtureMap.resource.id)
    expect((await post(imageId)).status).toBe(401)
    const wrongSecret = 'x'.repeat(env.LIVE_IMPORT_SECRET!.length)
    expect((await post(imageId, `Bearer ${wrongSecret}`)).status).toBe(401)
    expect(
      (await post('invalid', `Bearer ${env.LIVE_IMPORT_SECRET}`)).status
    ).toBe(400)
    expect(sendBatch).not.toHaveBeenCalled()

    const edited = structuredClone(fixtureMap)
    edited.gcps[0].geo = [4.891, 52.371]
    await live.saveMaps([edited])
    await live.flushPendingSnapshots()
    expect(live.persistErrors).toBe(0)
    expect(
      await db.query.maps.findFirst({ where: { imageId, latest: true } })
    ).toBeDefined()
    await live.saveMaps([fixtureMap])
    await live.flushPendingSnapshots()
    expect(transport).toHaveBeenCalledTimes(2)
    expect(transport).toHaveBeenLastCalledWith(
      `${env.PUBLIC_REST_BASE_URL}/internal/thumbnails/${imageId}`,
      expect.objectContaining({ method: 'POST', redirect: 'error' })
    )
    expect(sendBatch).toHaveBeenCalledTimes(2)
    expect(sendBatch).toHaveBeenLastCalledWith([
      { body: { type: 'thumbnail', imageId }, contentType: 'json' }
    ])
  } finally {
    transport.mockRestore()
    await live.close()
    await close()
  }
})

it('enables the Live publisher only with a secure REST URL and service credential', () => {
  const options = {
    PUBLIC_REST_BASE_URL: 'https://dev.api.allmaps.org',
    LIVE_IMPORT_SECRET: 'test-secret',
    THUMBNAILS_ENABLED: true
  }
  expect(
    createThumbnailPublisher({
      ...options,
      THUMBNAILS_ENABLED: false,
      LIVE_IMPORT_SECRET: undefined
    })
  ).toBeUndefined()
  expect(() =>
    createThumbnailPublisher({ ...options, LIVE_IMPORT_SECRET: undefined })
  ).toThrow('LIVE_IMPORT_SECRET')
  expect(() =>
    createThumbnailPublisher({
      ...options,
      PUBLIC_REST_BASE_URL: 'http://dev.api.allmaps.org'
    })
  ).toThrow('HTTPS')
})
