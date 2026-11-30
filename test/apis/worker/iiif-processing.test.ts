import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { schema } from '@allmaps/db'
import { eq } from 'drizzle-orm'
import { generateChecksum, generateId } from '../../../packages/id/src/index.ts'
import type { ProcessingTask } from '@allmaps/api-shared/processing'
import { resourceCurrent } from '@allmaps/api-shared/db'
import { deriveMetadata } from '../../../workers/iiif-processing/src/derive-metadata.ts'
import {
  importResource,
  publishThumbnails
} from '../../../workers/iiif-processing/src/tasks.ts'
import { submitBackfill } from '../../../tools/db/src/backfill.ts'
import { submit } from '../../../apis/rest/src/imports.ts'
import { createTestContext, type TestContext } from '../test/helpers/context.ts'
import { fixtureMap } from '../test/fixtures/map.ts'

const queue = {
  sendBatch: vi.fn(async (_messages: { body: ProcessingTask }[]) => {})
}
let context: TestContext
beforeAll(async () => {
  context = await createTestContext({ seed: 'map', processingQueue: queue })
})
afterAll(async () => {
  await context?.close()
})

it('publishes tasks, verifies content before writing and recomputes stale metadata', async () => {
  const { db } = context
  const data = JSON.parse(
    await readFile(
      new URL(
        '../../../packages/iiif-parser/test/input/manifest.3.sfo-1762679999.json',
        import.meta.url
      ),
      'utf8'
    )
  )
  const id = await generateId(data.id)
  const checksum = await generateChecksum(data)
  const sendBatch = vi.fn(async () => {})
  const fetchFn = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json(data))
  try {
    const url = data.id
    const body = { url, checksum }
    const response = await submit(db, { sendBatch }, 'manifest', [body, body])
    expect(response.status).toBe(202)
    expect(await response.text()).toBe('')
    expect(sendBatch).toHaveBeenCalledExactlyOnceWith(
      [body, body].map((item) => ({
        body: { type: 'import', resourceType: 'manifest', ...item }
      }))
    )
    expect(fetchFn).not.toHaveBeenCalled()
    const task = {
      type: 'import',
      resourceType: 'manifest',
      url,
      expectedId: id,
      checksum
    } as const
    await expect(
      importResource(db, { ...task, checksum: '0000000000000000' })
    ).rejects.toThrow('Checksum mismatch')
    expect(
      await db.query.manifests.findFirst({ where: { id } })
    ).toBeUndefined()
    await importResource(db, task)
    expect(await resourceCurrent(db, 'manifest', id, checksum)).toBe(false)
    const metadata = {
      type: 'metadata',
      resourceType: 'manifest',
      resourceId: id,
      sourceChecksum: checksum
    } as const
    let offset = 0
    while (await deriveMetadata(db, metadata, offset)) offset += 128
    const records = await db
      .select()
      .from(schema.derivedMetadata)
      .where(eq(schema.derivedMetadata.manifestId, id))
    expect(records.length).toBe(data.items.length + 1)
    expect(
      records.every(
        (row) => row.sourceChecksum === checksum && row.kind === 'year'
      )
    ).toBe(true)
    expect(
      (await submit(db, { sendBatch }, 'manifest', body, { expectedId: id }))
        .status
    ).toBe(204)
    await db
      .update(schema.manifests)
      .set({ updatedAt: new Date(0) })
      .where(eq(schema.manifests.id, id))
    expect(
      (await submit(db, { sendBatch }, 'manifest', body, { expectedId: id }))
        .status
    ).toBe(202)
    expect((await importResource(db, task)).checksum).toBe(checksum)
    expect(await resourceCurrent(db, 'manifest', id, checksum)).toBe(true)
  } finally {
    fetchFn.mockRestore()
  }
})

it('retries partial R2 writes before marking a georeferenced image ready', async () => {
  const { db } = context
  const imageId = await generateId(fixtureMap.resource.id)
  const fetchFn = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response('fixture image'))
  const put = vi
    .fn()
    .mockResolvedValue({})
    .mockRejectedValueOnce(new Error('R2 unavailable'))
  const transform = vi.fn(() => ({
    output: async () => ({ image: () => new Blob(['webp']).stream() })
  }))
  const bindings = {
    IMAGES: { input: () => ({ transform }) },
    THUMBNAILS: { put }
  } as unknown as Parameters<typeof publishThumbnails>[1]
  const image = () => db.query.images.findFirst({ where: { id: imageId } })
  try {
    await expect(
      publishThumbnails(db, bindings, imageId, false)
    ).rejects.toThrow('R2 unavailable')
    expect((await image())?.thumbnailUpdatedAt).toBeNull()
    put.mockClear()
    await publishThumbnails(db, bindings, imageId, false)
    expect(put.mock.calls.map(([key]) => key)).toEqual(
      [256, 512, 1024].map((size) => `thumbnails/${imageId}/${size}.webp`)
    )
    expect((await image())?.thumbnailUpdatedAt).toBeInstanceOf(Date)
    await publishThumbnails(db, bindings, imageId, false)
    expect(put).toHaveBeenCalledTimes(3)
  } finally {
    fetchFn.mockRestore()
  }
})

it('keeps thumbnail work out of dev backfills, including forced reruns', async () => {
  const { db } = context
  const configuration = JSON.parse(
    await readFile(
      new URL(
        '../../../workers/iiif-processing/wrangler.jsonc',
        import.meta.url
      ),
      'utf8'
    )
  )
  expect(configuration.env.dev.images).toBeUndefined()
  expect(configuration.env.dev.r2_buckets).toBeUndefined()
  expect(configuration.images.binding).toBe('IMAGES')
  expect(configuration.r2_buckets[0].binding).toBe('THUMBNAILS')
  const messages: ProcessingTask[] = []
  const publisher = {
    sendBatch: async (batch: { body: ProcessingTask }[]) => {
      messages.push(...batch.map((message) => message.body))
    }
  }
  expect(
    await submitBackfill(db, publisher, {
      mode: 'all',
      force: true,
      thumbnailsEnabled: false
    })
  ).toBeGreaterThan(0)
  expect(messages.every((task) => task.type === 'metadata')).toBe(true)
  expect(
    await submitBackfill(db, publisher, {
      mode: 'all',
      thumbnailsEnabled: false
    })
  ).toBe(0)
})

it.each(['images', 'manifests'])(
  'requires checksums for public %s submissions and returns immediately',
  async (resource) => {
    const { rest, env } = context
    const endpoint =
      env.PUBLIC_REST_BASE_URL + '/' + resource + '/1234567890abcdef'
    const submitRequest = (body: unknown) =>
      rest.handle(
        new Request(endpoint, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        })
      )
    const url = 'https://publisher.example/iiif/resource'
    const fetchFn = vi.spyOn(globalThis, 'fetch')
    try {
      expect((await submitRequest({ url })).status).toBe(422)
      const accepted = await submitRequest({
        url,
        checksum: '0123456789abcdef'
      })
      expect(accepted.status).toBe(202)
      expect(await accepted.text()).toBe('')
      queue.sendBatch.mockRejectedValueOnce(new Error('queue offline'))
      expect(
        (await submitRequest({ url, checksum: '0123456789abcdef' })).status
      ).toBe(503)
      expect(fetchFn).not.toHaveBeenCalled()
    } finally {
      fetchFn.mockRestore()
    }
  }
)

it('uses current canvas years before manifest years and omits ambiguous years', async () => {
  const { db, rest, env } = context
  const imageId = await generateId(fixtureMap.resource.id)
  const manifestId = 'year-manifest'
  const canvasIds = ['year-canvas-a', 'year-canvas-b']
  const uri = 'https://library.example/year/'
  await db
    .insert(schema.manifests)
    .values({ id: manifestId, uri, checksum: 'current' })
  await db
    .insert(schema.canvases)
    .values(
      canvasIds.map((id) => ({ id, uri: uri + id, width: 100, height: 200 }))
    )
  await db
    .insert(schema.manifestsToCanvases)
    .values(canvasIds.map((canvasId) => ({ manifestId, canvasId })))
  await db
    .insert(schema.canvasesToImages)
    .values(canvasIds.map((canvasId) => ({ imageId, canvasId })))
  const evidence = {
    manifestId,
    kind: 'year',
    sourceChecksum: 'current',
    processorVersion: 1
  }
  const readYear = async () => {
    const response = await rest.handle(
      new Request(env.PUBLIC_REST_BASE_URL + '/images/' + imageId + '/maps')
    )
    expect(response.status).toBe(200)
    const maps = await response.json<{ _allmaps: { year?: number } }[]>()
    return maps[0]._allmaps.year
  }
  await db.insert(schema.derivedMetadata).values({ ...evidence, value: 1900 })
  expect(await readYear()).toBe(1900)
  await db
    .insert(schema.derivedMetadata)
    .values({ ...evidence, canvasId: canvasIds[0], value: 1890 })
  expect(await readYear()).toBe(1890)
  await db
    .insert(schema.derivedMetadata)
    .values({ ...evidence, canvasId: canvasIds[1], value: 1880 })
  expect(await readYear()).toBeUndefined()
  await db
    .update(schema.derivedMetadata)
    .set({ sourceChecksum: 'older' })
    .where(eq(schema.derivedMetadata.canvasId, canvasIds[1]))
  expect(await readYear()).toBe(1890)
})
