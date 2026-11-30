import { afterAll, beforeAll, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { schema } from '@allmaps/db'
import {
  missingManifestMetadataForImage,
  missingThumbnails,
  resourceCurrent
} from '@allmaps/api-shared/db'
import { selectBackfillPage } from '@allmaps/api-shared/backfill'
import type { MetadataTask } from '@allmaps/api-shared/processing'
import { deriveMetadata } from '../../../workers/iiif-processing/src/derive-metadata.ts'
import { createTestContext, type TestContext } from '../test/helpers/context.ts'

let context: TestContext
beforeAll(async () => {
  context = await createTestContext({ seed: 'demo' })
})
afterAll(async () => {
  await context?.close()
})

it('finds a stale canvas even when its manifest result is current', async () => {
  const { db, seedCatalog } = context
  const { id } = seedCatalog!.manifests[0]
  const image = seedCatalog!.images[0]
  const [source] = await db
    .update(schema.manifests)
    .set({ updatedAt: new Date() })
    .where(eq(schema.manifests.id, id))
    .returning({ checksum: schema.manifests.checksum })
  const checksum = source.checksum!
  const task: MetadataTask = {
    type: 'metadata',
    resourceType: 'manifest',
    resourceId: id,
    sourceChecksum: checksum
  }
  await deriveMetadata(db, task, 0)
  const isCurrent = () => resourceCurrent(db, 'manifest', id, checksum, false)
  expect(await isCurrent()).toBe(true)

  await db
    .update(schema.derivedMetadata)
    .set({ processorVersion: 0 })
    .where(eq(schema.derivedMetadata.canvasId, image.canvasId))
  expect(await isCurrent()).toBe(false)
  expect(await missingManifestMetadataForImage(db, image.id)).toContainEqual(
    task
  )

  const backfill = {
    mode: 'metadata',
    thumbnailsEnabled: false,
    kind: 'year'
  } as const
  const pending = (target: 'canvas' | 'manifest') =>
    selectBackfillPage(db, 'manifest', { ...backfill, target }, '', 100)
  expect(await pending('manifest')).not.toContainEqual({ id, checksum })
  expect(await pending('canvas')).toContainEqual({ id, checksum })
  expect(
    await selectBackfillPage(db, 'image', { ...backfill, force: true }, '', 100)
  ).toEqual([])

  await deriveMetadata(db, { ...task, sourceChecksum: 'older' }, 0)
  expect(await isCurrent()).toBe(false)
  // Page zero contains the manifest; page one contains its canvas.
  const canvasTask = { ...task, target: 'canvas' } as const
  expect(await deriveMetadata(db, canvasTask, 0, 1)).toBe(true)
  expect(await isCurrent()).toBe(false)
  expect(await deriveMetadata(db, canvasTask, 1, 1)).toBe(false)
  expect(await isCurrent()).toBe(true)
})

it('selects only eligible images linked to the manifest, including on forced backfill', async () => {
  const { db, seedCatalog } = context
  const manifestId = seedCatalog!.manifests[0].id
  const imageId = seedCatalog!.images[0].id
  const pending = async (force = false) =>
    (await missingThumbnails(db, 'manifest', manifestId, { force })).map(
      (image) => image.id
    )
  expect(await pending()).toEqual([imageId])
  expect(
    await missingThumbnails(db, 'manifest', manifestId, { after: imageId })
  ).toEqual([])

  const image = eq(schema.images.id, imageId)
  await db
    .update(schema.images)
    .set({ thumbnailUpdatedAt: new Date() })
    .where(image)
  expect(await pending()).toEqual([])
  expect(await pending(true)).toEqual([imageId])
  await db.update(schema.images).set({ archived: true }).where(image)
  expect(await pending(true)).toEqual([])
})
