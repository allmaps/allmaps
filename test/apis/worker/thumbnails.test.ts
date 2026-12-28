import sharp from 'sharp'
import { expect, it, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { schema } from '@allmaps/db'
import { toDbMap3 } from '@allmaps/api-shared'
import { missingThumbnails } from '@allmaps/api-shared/db'
import { generateId } from '../../../packages/id/src/index.ts'
import { generateIiifChecksum, Image } from '@allmaps/iiif-parser'
import { createThumbnailPublisher } from '../../../apis/live/src/map-processing-publisher.ts'
import AllmapsShareDB from '../../../apis/live/src/sharedb/sharedb.ts'
import { storeImage } from '../../../packages/api-shared/src/queries/iiif.ts'
import { createTestContext } from '../test/helpers/context.ts'
import { fixtureMap } from '../test/fixtures/map.ts'
import {
  publishThumbnails,
  renderThumbnails,
  thumbnailSource
} from '@allmaps/api-shared/thumbnails'
import * as queueCodecs from '../../../workers/processing/src/encode-thumbnails.ts'
import * as backfillCodecs from '../../../tools/apis/src/thumbnail-backfill.ts'

it('encodes JPEGs and assembled tile pixels with the queue codecs', async () => {
  const width = 300
  const height = 600
  const image = sharp({
    create: { width, height, channels: 4, background: 'navy' }
  })
  const jpeg = new Uint8Array(await image.clone().jpeg().toBuffer())
  const pixels = new Uint8ClampedArray(await image.clone().raw().toBuffer())
  for (const input of [jpeg.buffer, { width, height, data: pixels }]) {
    const thumbnails = await queueCodecs.encodeThumbnails(input)
    expect(thumbnails.map(({ size }) => size)).toEqual([256, 512, 1024])
    for (const { size, bytes, width, height: outputHeight } of thumbnails) {
      const expectedHeight = Math.min(height, size)
      expect([width, outputHeight]).toEqual([
        expectedHeight / 2,
        expectedHeight
      ])
      expect(await sharp(bytes).metadata()).toMatchObject({
        format: 'webp',
        height: expectedHeight,
        width: expectedHeight / 2
      })
    }
  }
})

it('fetches missing image info for an active map without a footprint and reuses it on retry', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext({ seed: 'map' })
  onTestFinished(close)
  const uri = fixtureMap.resource.id
  const imageId = await generateId(uri)
  const { images, maps } = schema
  const image = () => db.query.images.findFirst({ where: { id: imageId } })
  const info = (await image())!.data as Record<string, unknown>
  await db.update(maps).set({ geoMask: null }).where(eq(maps.imageId, imageId))
  await db
    .update(images)
    .set({ data: null, checksum: null, embedded: true })
    .where(eq(images.id, imageId))
  const fetchSource = vi.spyOn(globalThis, 'fetch')
  onTestFinished(() => fetchSource.mockRestore())
  const put = vi.fn()
  const publish = () => publishThumbnails(db, { put }, backfillCodecs, imageId)

  await db.update(images).set({ archived: true }).where(eq(images.id, imageId))
  await publish()
  expect(fetchSource).not.toHaveBeenCalled()
  await db.update(images).set({ archived: false }).where(eq(images.id, imageId))

  // A similar or redirected service name alone cannot establish identity.
  fetchSource.mockResolvedValueOnce(
    Response.json({ ...info, id: uri + '-other' })
  )
  await expect(publish()).rejects.toThrow('different image service')
  expect((await image())!.data).toBeNull()
  expect(put).not.toHaveBeenCalled()

  fetchSource
    .mockResolvedValueOnce(Response.json(info))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
  await expect(publish()).rejects.toThrow()
  expect(await image()).toMatchObject({
    data: info,
    embedded: false,
    checksum: expect.any(String)
  })
  expect(await missingThumbnails(db, 'image', imageId)).toEqual([
    { id: imageId }
  ])
  const jpg = await sharp({
    create: { width: 10, height: 10, channels: 3, background: 'navy' }
  })
    .jpeg()
    .toBuffer()
  fetchSource.mockResolvedValueOnce(new Response(new Uint8Array(jpg)))
  await publish()
  expect(
    fetchSource.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url === uri + '/info.json')
  ).toHaveLength(2)
  expect(put).toHaveBeenCalledTimes(3)
  expect(await missingThumbnails(db, 'image', imageId)).toEqual([])
})

it('refreshes invalid saved image info and only stores a valid response for the same service', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext({ seed: 'map' })
  onTestFinished(close)
  const uri = fixtureMap.resource.id
  const imageId = await generateId(uri)
  const image = () => db.query.images.findFirst({ where: { id: imageId } })
  const info = (await image())!.data as Record<string, unknown>
  const invalid = { ...info }
  delete invalid.width
  delete invalid.height
  const saved = { data: invalid, checksum: 'old' }
  await db.update(schema.images).set(saved).where(eq(schema.images.id, imageId))

  const put = vi.fn()
  const publisherFetch = vi.fn()
  const publish = () =>
    publishThumbnails(
      db,
      { put },
      { ...backfillCodecs, publisherFetch },
      imageId
    )
  publisherFetch.mockResolvedValueOnce(Response.json(invalid))
  await expect(publish()).rejects.toThrow()
  expect(await image()).toMatchObject(saved)
  publisherFetch.mockResolvedValueOnce(
    Response.json({ ...info, id: uri + '-other' })
  )
  await expect(publish()).rejects.toThrow('different image service')
  expect(await image()).toMatchObject(saved)
  expect(put).not.toHaveBeenCalled()

  const jpg = await sharp({
    create: { width: 10, height: 10, channels: 3, background: 'navy' }
  })
    .jpeg()
    .toBuffer()
  publisherFetch
    .mockResolvedValueOnce(Response.json(info))
    .mockResolvedValueOnce(new Response(new Uint8Array(jpg)))
  await publish()
  expect(publisherFetch.mock.calls.map(([url]) => String(url))).toEqual([
    uri + '/info.json',
    uri + '/info.json',
    uri + '/info.json',
    expect.stringContaining('/default.jpg')
  ])
  expect(await image()).toMatchObject({
    data: info,
    checksum: await generateIiifChecksum('image', info)
  })
  expect(put).toHaveBeenCalledTimes(3)
  expect(await missingThumbnails(db, 'image', imageId)).toEqual([])
})

it('retries partial R2 writes before marking a georeferenced image ready', async ({
  onTestFinished
}) => {
  const { db, close, rest, annotations, env } = await createTestContext({
    seed: 'map'
  })
  onTestFinished(close)
  const imageId = await generateId(fixtureMap.resource.id)
  const image = () => db.query.images.findFirst({ where: { id: imageId } })
  const metadata = async () => {
    const { derivedMetadata } = schema
    const [row] = await db
      .select()
      .from(derivedMetadata)
      .where(
        and(
          eq(derivedMetadata.imageId, imageId),
          eq(derivedMetadata.kind, 'thumbnails')
        )
      )
    return row
  }
  const [map] = await db
    .select({ id: schema.maps.id })
    .from(schema.maps)
    .where(eq(schema.maps.imageId, imageId))
  const apiMap = async () => {
    const response = await rest.handle(
      new Request(`${env.PUBLIC_REST_BASE_URL}/maps/${map.id}`)
    )
    expect(response.status).toBe(200)
    return response.json()
  }
  const source = (await image())!.data as Record<string, unknown>
  await db
    .update(schema.images)
    .set({ checksum: null })
    .where(eq(schema.images.id, imageId))
  const jpg = new Uint8Array(
    await sharp({
      create: { width: 800, height: 400, channels: 3, background: 'navy' }
    })
      .jpeg()
      .toBuffer()
  )
  const fetchFn = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(jpg))
  const put = vi
    .fn()
    .mockResolvedValue({})
    .mockResolvedValueOnce({})
    .mockRejectedValueOnce(new Error('R2 unavailable'))
  try {
    await expect(
      publishThumbnails(db, { put }, backfillCodecs, imageId)
    ).rejects.toThrow('R2 unavailable')
    expect(await metadata()).toBeUndefined()
    expect(await apiMap()).not.toHaveProperty('_allmaps.image.thumbnail')
    expect(put).toHaveBeenCalledTimes(2)
    put.mockClear()
    fetchFn.mockClear()
    await Promise.all([
      publishThumbnails(db, { put }, backfillCodecs, imageId),
      publishThumbnails(db, { put }, backfillCodecs, imageId)
    ])
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(put.mock.calls.map(([key]) => key)).toEqual(
      [256, 512, 1024].map((size) => `${imageId}/${size}.webp`)
    )
    for (const [index, width] of [256, 512, 800].entries()) {
      const [, body, options] = put.mock.calls[index]
      expect(await sharp(body).metadata()).toMatchObject({
        format: 'webp',
        width,
        height: width / 2
      })
      expect(options.httpMetadata).toEqual({
        contentType: 'image/webp',
        cacheControl: 'public, max-age=3600'
      })
    }
    const published = await metadata()
    const sizes = [
      { size: 256, width: 256, height: 128 },
      { size: 512, width: 512, height: 256 },
      { size: 1024, width: 800, height: 400 }
    ]
    expect(published).toMatchObject({
      sourceChecksum: (await image())!.checksum,
      processorVersion: 1,
      value: { sizes }
    })
    expect(published?.computedAt).toBeInstanceOf(Date)

    const setPublishedSizes = (publishedSizes: typeof sizes) =>
      db
        .update(schema.derivedMetadata)
        .set({ value: { sizes: publishedSizes } })
        .where(
          and(
            eq(schema.derivedMetadata.imageId, imageId),
            eq(schema.derivedMetadata.kind, 'thumbnails')
          )
        )
    await setPublishedSizes([])
    expect(await apiMap()).not.toHaveProperty('_allmaps.image.thumbnail')
    await setPublishedSizes([sizes[2], sizes[0], sizes[1]])
    const thumbnails = sizes.map(({ size, width, height }) => ({
      id: `${env.PUBLIC_THUMBNAILS_BASE_URL}/${imageId}/${size}.webp`,
      type: 'Image',
      format: 'image/webp',
      width,
      height
    }))
    const mapResponse = await apiMap()
    expect(mapResponse).not.toHaveProperty('_allmaps.image.thumbnails')
    expect(mapResponse).toHaveProperty('_allmaps.image.thumbnail', thumbnails)
    const annotation = await annotations.handle(
      new Request(`${env.PUBLIC_ANNOTATIONS_BASE_URL}/maps/${map.id}`)
    )
    expect(await annotation.json()).toHaveProperty(
      'body._allmaps.image.thumbnail',
      thumbnails
    )
    for (const path of ['/images', `/images/${imageId}`]) {
      const response = await rest.handle(
        new Request(env.PUBLIC_REST_BASE_URL + path)
      )
      expect(response.status).toBe(200)
      const json = await response.json()
      const image = Array.isArray(json) ? json[0] : json
      expect(image).not.toHaveProperty('thumbnailUpdatedAt')
    }
    await publishThumbnails(db, { put }, backfillCodecs, imageId)
    expect(put).toHaveBeenCalledTimes(3)
    await storeImage(db, source)
    expect(await missingThumbnails(db, 'image', imageId)).toEqual([])
    await storeImage(db, { ...source, width: 1200 })
    expect(await apiMap()).not.toHaveProperty('_allmaps.image.thumbnail')
    expect(await missingThumbnails(db, 'image', imageId)).toEqual([
      { id: imageId }
    ])
    fetchFn.mockImplementationOnce(async () => {
      await storeImage(db, { ...source, width: 1400 })
      return new Response(jpg)
    })
    // PGlite has one connection. Exercise the renderer directly to interleave a source edit.
    await expect(
      renderThumbnails(db, { put }, backfillCodecs, imageId)
    ).rejects.toThrow('Image changed')
    expect(put).toHaveBeenCalledTimes(3)
    expect(await missingThumbnails(db, 'image', imageId)).toEqual([
      { id: imageId }
    ])
    await publishThumbnails(db, { put }, backfillCodecs, imageId)
    expect(put).toHaveBeenCalledTimes(6)
    expect((await metadata())?.sourceChecksum).toBe((await image())!.checksum)
    await storeImage(db, source)
    put
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('R2 unavailable'))
    await expect(
      publishThumbnails(db, { put }, backfillCodecs, imageId)
    ).rejects.toThrow('R2 unavailable')
    await storeImage(db, { ...source, width: 1400 })
    expect(await missingThumbnails(db, 'image', imageId)).toEqual([
      { id: imageId }
    ])
  } finally {
    fetchFn.mockRestore()
  }
})

it.for([
  { name: 'Sharp', codecs: backfillCodecs },
  { name: 'jSquash', codecs: queueCodecs }
])(
  'checks the tile budget and stitches JPEGs with $name',
  async ({ codecs }, { onTestFinished }) => {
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
    await expect(thumbnailSource(oversized, codecs.decodeJpeg)).rejects.toThrow(
      'no bounded thumbnail'
    )
    expect(grid).not.toHaveBeenCalled()
    expect(tile).not.toHaveBeenCalled()
    expect(fetchFn).not.toHaveBeenCalled()
    const sheet = await thumbnailSource(info([16, 32]), codecs.decodeJpeg)
    if (sheet.input instanceof ArrayBuffer)
      throw new Error('Expected stitched tile pixels')
    expect(sheet.input).toMatchObject({ width: 512, height: 512 })
    // The final tile is red and its left neighbor is blue.
    const boundary = (448 * sheet.input.width + 448) * 4
    const pixels = sheet.input.data
    expect(pixels[boundary - 2]).toBeGreaterThan(240)
    expect(pixels[boundary - 1]).toBe(255)
    expect(pixels[boundary]).toBeGreaterThan(240)
    expect(pixels[boundary + 2]).toBeLessThan(10)
    expect(pixels[boundary + 3]).toBe(255)
    expect(fetchFn).toHaveBeenCalledTimes(64)
  }
)

it('queues thumbnails after an edit without a footprint commits and recovers on a later edit', async () => {
  const sendBatch = vi
    .fn()
    .mockRejectedValueOnce(new Error('queue unavailable'))
    .mockResolvedValue(undefined)
  const { db, close, rest, env } = await createTestContext({
    seed: 'map',
    processingQueues: {
      bulk: { sendBatch },
      interactive: { sendBatch: vi.fn() }
    }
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
    edited.gcps = []
    await live.saveMaps([edited])
    await live.flushPendingSnapshots()
    expect(live.persistErrors).toBe(0)
    expect(
      await db.query.maps.findFirst({ where: { imageId, latest: true } })
    ).toMatchObject({ geoMask: null })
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

it.for([true, false])(
  'honors THUMBNAILS_ENABLED=%s in the local API runner',
  async (enabled, { onTestFinished }) => {
    const sendBatch = vi.fn()
    const { close } = await createTestContext({
      seed: 'map',
      thumbnailsEnabled: enabled,
      processingQueues: {
        bulk: { sendBatch },
        interactive: { sendBatch: vi.fn() }
      }
    })
    onTestFinished(close)
    if (enabled) {
      expect(sendBatch).toHaveBeenCalledExactlyOnceWith([
        {
          body: {
            type: 'thumbnail',
            imageId: await generateId(fixtureMap.resource.id)
          },
          contentType: 'json'
        }
      ])
    } else {
      expect(sendBatch).not.toHaveBeenCalled()
    }
  }
)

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

it('verifies escaped service IDs and keeps thumbnail keys on the edited image', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext({ seed: 'map' })
  onTestFinished(close)
  const base = (await db.select().from(schema.images))[0]
  const map = await toDbMap3(fixtureMap)
  const uri = 'https://fixtures.allmaps.test/iiif/item%252F123'
  const declared = uri.replace('%252F', '%2F')
  const id = await generateId(uri)
  const alias = await generateId(declared)
  await db
    .insert(schema.images)
    .values({ id, uri, width: base.width, height: base.height })
  await db.insert(schema.maps).values({
    id,
    imageId: id,
    checksum: id,
    imageChecksum: id,
    version: 1,
    map
  })
  const info = { ...(base.data as Record<string, unknown>), id: declared }
  const publisherFetch = vi.fn()
  const put = vi.fn()
  const publish = () =>
    publishThumbnails(db, { put }, { ...backfillCodecs, publisherFetch }, id)
  const aliases = () =>
    db
      .select()
      .from(schema.imageAliases)
      .where(eq(schema.imageAliases.imageId, alias))
  publisherFetch
    .mockResolvedValueOnce(Response.json(info))
    .mockResolvedValueOnce(Response.json({ ...info, width: 1 }))
  await expect(publish()).rejects.toThrow('different image service')
  expect(await aliases()).toEqual([])
  // An independently stored service cannot be claimed even if the two
  // endpoints currently report identical metadata.
  await db.insert(schema.images).values({ id: alias, uri: declared })
  publisherFetch
    .mockResolvedValueOnce(Response.json(info))
    .mockResolvedValueOnce(Response.json(info))
  await expect(publish()).rejects.toThrow('different image service')
  expect(await aliases()).toEqual([])
  expect(put).not.toHaveBeenCalled()
  await db.delete(schema.images).where(eq(schema.images.id, alias))

  const jpeg = await sharp({
    create: { width: 10, height: 10, channels: 3, background: 'navy' }
  })
    .jpeg()
    .toBuffer()
  publisherFetch
    .mockResolvedValueOnce(Response.json(info))
    .mockResolvedValueOnce(Response.json(info))
    .mockResolvedValueOnce(new Response(new Uint8Array(jpeg)))
  await publish()
  expect(await aliases()).toEqual([{ imageId: alias, canonicalImageId: id }])
  expect(await db.query.images.findFirst({ where: { id } })).toMatchObject({
    uri,
    data: { id: uri }
  })
  expect(
    await db.query.images.findFirst({ where: { id: alias } })
  ).toBeUndefined()
  expect(put.mock.calls.map(([key]) => key)).toEqual([
    id + '/256.webp',
    id + '/512.webp',
    id + '/1024.webp'
  ])
})
