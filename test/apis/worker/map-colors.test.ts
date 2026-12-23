import type { ApiMap } from '@allmaps/api-shared/types'
import AllmapsShareDB from '../../../apis/live/src/sharedb/sharedb.ts'
import { eq, sql } from 'drizzle-orm'
import { expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { schema } from '@allmaps/db'
import {
  enqueueMapColors,
  processMapColors,
  refreshMapColorInputs
} from '@allmaps/api-shared/map-processes'
import {
  httpProcessingQueue,
  type ProcessingQueue,
  type ProcessingTask
} from '@allmaps/api-shared/processing'
import { thumbnailDetector } from '../../../workers/processing/src/map-colors.ts'
import { countCandidates } from '../../../tools/apis/src/backfill.ts'
import { createTestContext } from '../test/helpers/context.ts'
import { fixtureMap } from '../test/fixtures/map.ts'

it('delays individual map inputs, rejects stale inputs and publishes masked shares', async ({
  onTestFinished
}) => {
  const { db, close, rest, annotations, env, shareDb } =
    await createTestContext({ seed: 'map' })
  onTestFinished(close)
  const { maps, images, derivedMetadata } = schema
  const [image] = await db.select().from(images)
  const [map] = await db.select().from(maps)
  // Two masks share one scan. The right two-thirds of the thumbnail are blue.
  const right = structuredClone(fixtureMap)
  right.resourceMask = [
    [500, 0],
    [1000, 0],
    [1000, 1000],
    [500, 1000]
  ]
  await shareDb.saveMaps([fixtureMap, right])
  await shareDb.flushPendingSnapshots()
  const siblings = await db
    .select({ id: maps.id })
    .from(maps)
    .where(eq(maps.latest, true))
  const sibling = siblings.find((row) => row.id !== map.id)!
  const readColors = async (id: string) => {
    const response = await rest.handle(
      new Request(env.PUBLIC_REST_BASE_URL + '/maps/' + id)
    )
    expect(response.status).toBe(200)
    return ((await response.json()) as ApiMap)._allmaps?.prominentColors
  }
  expect(await readColors(map.id)).toBeUndefined()
  await db
    .update(images)
    .set({ checksum: 'ready' })
    .where(eq(images.id, image.id))
  await db.insert(derivedMetadata).values({
    imageId: image.id,
    kind: 'thumbnails',
    sourceChecksum: 'ready',
    processorVersion: 1,
    value: { sizes: [] }
  })
  expect(await countCandidates(db, 'prominent-colors')).toBe(1)
  await refreshMapColorInputs(db, image.id)
  const sendBatch = vi
    .fn<ProcessingQueue['sendBatch']>()
    .mockResolvedValue(undefined)
  const queued = async (backfill = false) => {
    sendBatch.mockClear()
    await enqueueMapColors(db, { sendBatch }, image.id, backfill)
    const [message] = sendBatch.mock.calls[0][0]
    const { body } = message
    if (body.type !== 'map-colors') throw new Error('Expected map colors')
    return { maps: body.maps, delay: message.delaySeconds }
  }
  const first = await queued()
  expect(first.delay).toBe(120)
  const original = first.maps.find((item) => item.mapId === map.id)!
  const siblingInput = first.maps.find((item) => item.mapId === sibling.id)!
  const notify = vi.fn().mockResolvedValue(undefined)
  const live = new AllmapsShareDB({ db }, notify)
  onTestFinished(() => live.close())
  const edit = async (edited: typeof fixtureMap) => {
    await live.updateMap(map.id, edited)
    await live.flushPendingSnapshots()
  }
  const gcpEdit = structuredClone(fixtureMap)
  gcpEdit.gcps[0].geo = [4.892, 52.371]
  await edit(gcpEdit)
  expect((await queued()).maps).toEqual(
    expect.arrayContaining([original, siblingInput])
  )
  expect(notify).not.toHaveBeenCalled()
  await edit(right)
  const intermediate = (await queued()).maps.find(
    (item) => item.mapId === map.id
  )!
  expect(intermediate.inputChecksum).toBe(siblingInput.inputChecksum)
  expect(intermediate.inputChecksum).not.toBe(original.inputChecksum)
  await edit(fixtureMap)
  expect(notify).toHaveBeenCalledTimes(2)
  const afterRevert = await queued()
  expect(afterRevert.maps).toEqual(
    expect.arrayContaining([original, siblingInput])
  )

  const bytes = await sharp({
    create: { width: 12, height: 8, channels: 4, background: '#ff0000' }
  })
    .composite([
      {
        input: await sharp({
          create: { width: 8, height: 8, channels: 4, background: '#0000ff' }
        })
          .png()
          .toBuffer(),
        left: 4,
        top: 0
      }
    ])
    .webp({ lossless: true })
    .toBuffer()
  const get = vi
    .fn()
    .mockResolvedValue({ arrayBuffer: () => new Uint8Array(bytes).buffer })
  const detector = () =>
    thumbnailDetector({ get } as unknown as R2Bucket, image.id)
  // A stale task cannot pick up a sibling that still has the same checksum.
  await processMapColors(db, image.id, [intermediate], detector)
  expect(get).not.toHaveBeenCalled()
  // The original task matches again after reverting the mask.
  await processMapColors(db, image.id, first.maps, detector)
  expect(get).toHaveBeenCalledExactlyOnceWith(image.id + '/512.webp')
  expect(await readColors(sibling.id)).toEqual([{ rgb: [0, 0, 255], share: 1 }])
  const colors = await readColors(map.id)
  expect(colors).toHaveLength(2)
  expect(colors).toEqual(
    expect.arrayContaining([
      { rgb: [0, 0, 255], share: 0.667 },
      { rgb: [255, 0, 0], share: 0.333 }
    ])
  )
  const annotation = await annotations.handle(
    new Request(env.PUBLIC_ANNOTATIONS_BASE_URL + '/maps/' + map.id)
  )
  expect(await annotation.json()).toHaveProperty(
    'body._allmaps.prominentColors',
    colors
  )
  await processMapColors(db, image.id, afterRevert.maps, detector)
  expect(get).toHaveBeenCalledTimes(1)
  expect(await countCandidates(db, 'prominent-colors')).toBe(0)

  // Published rows can be invalidated before a new thumbnail exists.
  await db
    .update(images)
    .set({ checksum: 'replaced' })
    .where(eq(images.id, image.id))
  expect(await readColors(map.id)).toBeUndefined()
  const old = sql`now() - interval '1 day'`
  await db.update(maps).set({ updatedAt: old })
  await db
    .update(derivedMetadata)
    .set({ sourceChecksum: 'replaced', computedAt: old })
  expect(await countCandidates(db, 'prominent-colors')).toBe(1)
  await refreshMapColorInputs(db, image.id)
  expect((await queued(true)).delay).toBe(0)
})

it('preserves the Cloudflare delivery delay through the backfill HTTP producer', async ({
  onTestFinished
}) => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({ success: true }))
  onTestFinished(() => fetch.mockRestore())
  const body: ProcessingTask = {
    type: 'map-colors',
    imageId: '0000000000000000',
    maps: [
      { mapId: 'map-id', inputChecksum: '0123456789abcdef0123456789abcdef' }
    ]
  }
  await httpProcessingQueue(
    {
      CLOUDFLARE_ACCOUNT_ID: 'account',
      BULK_QUEUE_ID: 'bulk-queue',
      INTERACTIVE_QUEUE_ID: 'interactive-queue',
      IIIF_QUEUE_TOKEN: 'token'
    },
    'bulk'
  )!.sendBatch([{ body, contentType: 'json', delaySeconds: 120 }])
  expect(fetch.mock.calls[0][0]).toBe(
    'https://api.cloudflare.com/client/v4/accounts/account/queues/bulk-queue/messages/batch'
  )
  const request = JSON.parse(String(fetch.mock.calls[0][1]?.body))
  expect(request.messages).toEqual([
    { body, content_type: 'json', delay_seconds: 120 }
  ])
})
