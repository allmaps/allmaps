import { eq } from 'drizzle-orm'
import { expect, it } from 'vitest'

import { schema } from '@allmaps/db'
import { createTestContext } from './helpers/context.ts'

it('returns the same unambiguous year on REST maps and annotation bodies', async ({
  onTestFinished
}) => {
  const { db, rest, annotations, env, close } = await createTestContext({
    seed: 'map'
  })
  onTestFinished(close)
  const [image] = await db.select({ id: schema.images.id }).from(schema.images)
  const manifestId = 'year-manifest'
  const canvasIds = ['year-canvas-a', 'year-canvas-b']
  const uri = 'https://fixtures.allmaps.test/atlas/'
  await db
    .insert(schema.manifests)
    .values({ id: manifestId, uri, checksum: 'current' })
  await db
    .insert(schema.canvases)
    .values(
      canvasIds.map((id) => ({ id, uri: uri + id, width: 1000, height: 1000 }))
    )
  await db
    .insert(schema.manifestsToCanvases)
    .values(canvasIds.map((canvasId) => ({ manifestId, canvasId })))
  await db
    .insert(schema.canvasesToImages)
    .values(canvasIds.map((canvasId) => ({ imageId: image.id, canvasId })))

  async function expectYear(year?: number) {
    const path = '/manifests/' + manifestId
    const mapResponse = await rest.handle(
      new Request(env.PUBLIC_REST_BASE_URL + path + '/maps')
    )
    const annotationResponse = await annotations.handle(
      new Request(env.PUBLIC_ANNOTATIONS_BASE_URL + path)
    )
    expect(mapResponse.status).toBe(200)
    expect(annotationResponse.status).toBe(200)
    const [map] = await mapResponse.json()
    const {
      items: [annotation]
    } = await annotationResponse.json()
    expect(map._allmaps.year).toBe(year)
    expect(annotation.body._allmaps.year).toBe(year)
  }

  const evidence = {
    manifestId,
    kind: 'year',
    sourceChecksum: 'current',
    processorVersion: 3
  }
  const metadata = schema.derivedMetadata
  await expectYear()
  await db.insert(metadata).values([
    { ...evidence, value: 1745 },
    { ...evidence, canvasId: canvasIds[0], value: null },
    { ...evidence, canvasId: canvasIds[1], kind: 'other', value: 1900 }
  ])
  await expectYear(1745)
  await db
    .update(metadata)
    .set({ value: 1740 })
    .where(eq(metadata.canvasId, canvasIds[0]))
  await expectYear(1740)
  await db
    .insert(metadata)
    .values({ ...evidence, canvasId: canvasIds[1], value: 1740 })
  await expectYear(1740)
  await db
    .update(metadata)
    .set({ value: 1730 })
    .where(eq(metadata.canvasId, canvasIds[1]))
  await expectYear()
  await db
    .update(metadata)
    .set({ sourceChecksum: 'stale' })
    .where(eq(metadata.canvasId, canvasIds[1]))
  await expectYear(1740)
  await db
    .update(metadata)
    .set({ processorVersion: 1 })
    .where(eq(metadata.canvasId, canvasIds[0]))
  await expectYear(1745)
})
