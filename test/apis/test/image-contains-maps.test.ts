import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFile } from 'node:fs/promises'
import { and, eq } from 'drizzle-orm'
import { schema } from '@allmaps/db/schema'
import type { PgliteDb } from '@allmaps/db'
import {
  DbImageDocumentSchema,
  getImageDocumentContainsMaps,
  getImageDocumentMaps
} from '@allmaps/db/maps'
import { toDbMap3 } from '@allmaps/api-shared'
import { migrateImage } from '@allmaps/api-shared/db'
import { getIiifFixtureJson } from '@allmaps/tools-iiif-server'

import { createTestContext, type TestContext } from './helpers/context.ts'
import { fixtureMap } from './fixtures/map.ts'
import { importResource } from '../../../workers/iiif-processing/src/import-resource.ts'

describe('image document schema', () => {
  it('distinguishes empty, classified and mapped documents without stripping data', async () => {
    const map = await toDbMap3(fixtureMap)
    for (const [document, containsMaps] of [
      [{}, null],
      [{ containsMaps: false }, false],
      [{ [map.id]: map }, true],
      [{ containsMaps: { ...map, id: 'containsMaps' } }, true]
    ] as const) {
      const parsed = DbImageDocumentSchema.parse(document)
      expect(parsed).toEqual(document)
      expect(getImageDocumentContainsMaps(parsed)).toBe(containsMaps)
      expect(Object.keys(getImageDocumentMaps(parsed))).toHaveLength(
        containsMaps === true ? 1 : 0
      )
    }
    for (const invalid of [
      null,
      [],
      { containsMaps: true },
      { containsMaps: null },
      { containsMaps: false, extra: true },
      { containsMaps: false, [map.id]: map },
      { invalid: {} }
    ]) {
      expect(DbImageDocumentSchema.safeParse(invalid).success).toBe(false)
    }
  })

  it('accepts existing version 1 and version 2 maps', async () => {
    const map = await toDbMap3(fixtureMap)
    const legacyMaps = [
      { ...map, version: 2 },
      {
        id: map.id,
        version: 1,
        image: map.resource,
        pixelMask: map.resourceMask,
        gcps: {}
      }
    ]
    for (const legacy of legacyMaps) {
      expect(
        DbImageDocumentSchema.safeParse({ [map.id]: legacy }).success
      ).toBe(true)
    }
  })
})

describe('image classification through ShareDB', () => {
  let context: TestContext
  type Document = ReturnType<TestContext['shareDb']['connection']['get']>
  const documents: Document[] = []

  beforeEach(async () => {
    vi.stubGlobal('fetch', () => {
      throw new Error('Classification tests must not use the network')
    })
    context = await createTestContext({ seed: 'demo' })
  })

  afterEach(async () => {
    for (const document of documents.splice(0)) document.destroy()
    try {
      await context?.close()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  function rest(path: string, init?: RequestInit) {
    return context.rest.handle(
      new Request(`${context.env.PUBLIC_REST_BASE_URL}${path}`, init)
    )
  }

  function unmappedImage() {
    return context.seedCatalog!.images.find(
      (image) =>
        !context.seedCatalog!.maps.some((map) => map.imageId === image.id)
    )!
  }

  async function imageManifest(canvasId: string) {
    const [relation] = await context.db
      .select()
      .from(schema.manifestsToCanvases)
      .where(eq(schema.manifestsToCanvases.canvasId, canvasId))
    return context.seedCatalog!.manifests.find(
      (manifest) => manifest.id === relation!.manifestId
    )!
  }

  async function openDocument(
    imageId: string,
    connection = context.shareDb.connection
  ) {
    const document = connection.get('images', imageId)
    documents.push(document)
    await new Promise<void>((resolve, reject) =>
      document.subscribe((error) => (error ? reject(error) : resolve()))
    )
    if (!document.type) {
      await new Promise<void>((resolve, reject) =>
        document.create({}, 'json1', (error) =>
          error ? reject(error) : resolve()
        )
      )
    }
    return document
  }

  function submit(document: Document, operation: unknown[]) {
    return new Promise<void>((resolve, reject) =>
      document.submitOp(operation, {}, (error) =>
        error ? reject(error) : resolve()
      )
    )
  }

  async function classify(imageId: string) {
    const document = await openDocument(imageId)
    await submit(document, ['containsMaps', { i: false }])
    await context.shareDb.flushPendingSnapshots()
    expect(context.shareDb.persistErrors).toBe(0)
    return document
  }

  it('versions the marker and filters every image candidate path before limits', async () => {
    const image = unmappedImage()
    const manifest = await imageManifest(image.canvasId)
    // Keep another unknown candidate in the same organization and manifest.
    await context.db.insert(schema.images).values({
      id: 'eligible-image',
      uri: `${image.uri}-eligible`
    })
    await context.db.insert(schema.canvasesToImages).values({
      canvasId: image.canvasId,
      imageId: 'eligible-image'
    })
    const before = await (await rest(`/images/${image.id}`)).json()
    expect(before.containsMaps).toBeNull()
    const document = await classify(image.id)
    expect(document.data).toEqual({ containsMaps: false })
    const version = document.version
    document.destroy()
    const reopened = await openDocument(image.id)
    expect(reopened.data).toEqual({ containsMaps: false })
    expect(reopened.version).toBe(version)
    const operations = await context.db
      .select()
      .from(schema.ops)
      .where(eq(schema.ops.docId, image.id))
    expect(operations.length).toBeGreaterThanOrEqual(2)

    for (const path of [
      '/images?georeferenced=false&limit=1',
      '/images/random?georeferenced=false&limit=1',
      `/organizations/${manifest.organizationId}/images?georeferenced=false&limit=1`,
      `/images/random?georeferenced=false&organizationId=${manifest.organizationId}&limitPerOrganization=1`,
      `/images/random?georeferenced=false&organizationId=${manifest.organizationId}&limitPerOrganization=1&requireOrganizationManifest=true`
    ]) {
      const response = await rest(path)
      expect(response.status, path).toBe(200)
      const images = await response.json()
      expect(images, path).toHaveLength(1)
      expect(images[0].id, path).toBe(
        `${context.env.PUBLIC_REST_BASE_URL}/images/eligible-image`
      )
    }
    expect(await (await rest(`/images/${image.id}`)).json()).toMatchObject({
      containsMaps: false,
      maps: []
    })
    expect(
      (await (await rest('/images')).json()).some(
        (row: { containsMaps: boolean | null }) => row.containsMaps === false
      )
    ).toBe(true)
    const mappedResponse = await rest('/images?georeferenced=true')
    expect(mappedResponse.status).toBe(200)
    const mappedImages = await mappedResponse.json()
    expect(mappedImages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: `${context.env.PUBLIC_REST_BASE_URL}/images/${context.seedCatalog!.maps[0].imageId}`
        })
      ])
    )
    expect(
      mappedImages.every((row: { maps: unknown[] }) => row.maps.length > 0)
    ).toBe(true)
    const canvas = await (await rest(`/canvases/${image.canvasId}`)).json()
    expect(
      canvas.images.find((row: { id: string }) => row.id.endsWith(image.id))
    ).toMatchObject({ containsMaps: false })
    const fetchedManifest = await (
      await rest(`/manifests/${manifest.id}`)
    ).json()
    expect(
      fetchedManifest.canvases.flatMap(
        (canvas: { images: unknown[] }) => canvas.images
      )
    ).toEqual(
      expect.arrayContaining([expect.objectContaining({ containsMaps: false })])
    )
  })

  it('persists an existing map whose ID is containsMaps', async () => {
    const image = unmappedImage()
    const document = await openDocument(image.id)
    const map = await toDbMap3(fixtureMap)
    map.id = 'containsMaps'
    map.resource.id = image.id
    map.resource.uri = image.uri
    await submit(document, ['containsMaps', { i: map }])
    await context.shareDb.flushPendingSnapshots()
    expect(context.shareDb.persistErrors).toBe(0)
    expect(
      (await (await rest(`/images/${image.id}`)).json()).containsMaps
    ).toBe(true)
    const [persisted] = await context.db
      .select()
      .from(schema.maps)
      .where(eq(schema.maps.id, map.id))
    expect(persisted).toMatchObject({ imageId: image.id, latest: true })
  })

  it('rejects invalid operations without changing durable data or the projection', async () => {
    const image = unmappedImage()
    const document = await openDocument(image.id)
    await context.shareDb.flushPendingSnapshots()
    const before = await context.db
      .select()
      .from(schema.snapshots)
      .where(eq(schema.snapshots.docId, image.id))
    await expect(
      submit(document, ['containsMaps', { i: true }])
    ).rejects.toBeDefined()
    await context.shareDb.flushPendingSnapshots()
    expect(
      await context.db
        .select()
        .from(schema.snapshots)
        .where(eq(schema.snapshots.docId, image.id))
    ).toEqual(before)
    expect(
      (await (await rest(`/images/${image.id}`)).json()).containsMaps
    ).toBeNull()

    const missing = await openDocument('unregistered-image')
    await expect(
      submit(missing, ['containsMaps', { i: false }])
    ).rejects.toThrow('Register the IIIF image')

    const mapped = await openDocument(context.seedCatalog!.maps[0].imageId)
    await expect(
      submit(mapped, ['containsMaps', { i: false }])
    ).rejects.toBeDefined()
    expect(Object.keys(mapped.data)).not.toContain('containsMaps')
  })

  it('keeps alias exclusion and cursor pagination when filtering unclassified images', async () => {
    const image = unmappedImage()
    const manifest = await imageManifest(image.canvasId)
    await classify(image.id)
    const identifiers = [
      '0000000000000000',
      '1111111111111111',
      '2222222222222222'
    ]
    await context.db.insert(schema.images).values(
      identifiers.map((id) => ({
        id,
        uri: `${image.uri}-${id}`
      }))
    )
    await context.db.insert(schema.imageAliases).values({
      imageId: identifiers[0],
      canonicalImageId: identifiers[1]
    })
    let path = `/organizations/${manifest.organizationId}/images?georeferenced=false&cursor=*&limit=1`
    for (const id of identifiers.slice(1)) {
      const response = await rest(path)
      expect(response.status).toBe(200)
      expect(
        (await response.json()).map((image: { id: string }) => image.id)
      ).toEqual([`${context.env.PUBLIC_REST_BASE_URL}/images/${id}`])
      const next = response.headers
        .get('Link')
        ?.match(/<([^>]+)>; rel="next"/)?.[1]
      if (id === identifiers[1]) {
        expect(next).toBeDefined()
        const url = new URL(next!)
        path = url.pathname + url.search
      } else {
        expect(next).toBeUndefined()
      }
    }
  })

  it('preserves the marker and its projection when an image URI is migrated', async () => {
    const image = unmappedImage()
    await classify(image.id)
    const [stored] = await context.db
      .select()
      .from(schema.images)
      .where(eq(schema.images.id, image.id))
    const uri = 'https://migration.example/images/no-maps'
    vi.stubGlobal('fetch', async () =>
      Response.json({
        id: uri,
        type: 'ImageService3',
        profile: 'level2',
        protocol: 'http://iiif.io/api/image',
        width: stored.width,
        height: stored.height
      })
    )
    const migrated = await migrateImage(
      context.db,
      image.id,
      `${uri}/info.json`
    )
    expect(await (await rest(`/images/${migrated.id}`)).json()).toMatchObject({
      containsMaps: false,
      maps: []
    })
    const document = await openDocument(migrated.id)
    expect(document.data).toEqual({ containsMaps: false })
    const redirect = await rest(`/images/${image.id}`)
    expect(redirect.status).toBe(302)
  })

  it.each(['import', 'update'] as const)(
    'clears classification atomically on map %s and retires the final map',
    async (method) => {
      const image = unmappedImage()
      const document = await classify(image.id)
      const map = {
        ...fixtureMap,
        resource: { ...fixtureMap.resource, id: image.uri }
      }
      if (method === 'import') {
        await context.shareDb.saveMaps([map])
      } else {
        await context.shareDb.updateMap('new-map', map)
      }
      await context.shareDb.flushPendingSnapshots()
      expect(context.shareDb.persistErrors).toBe(0)
      expect(DbImageDocumentSchema.safeParse(document.data).success).toBe(true)
      expect(Object.keys(document.data)).toHaveLength(1)
      expect(document.data).not.toHaveProperty('containsMaps')
      expect(
        (await (await rest(`/images/${image.id}`)).json()).containsMaps
      ).toBe(true)
      const mapId = Object.keys(document.data)[0]
      const rowsBefore = await context.db
        .select()
        .from(schema.maps)
        .where(eq(schema.maps.imageId, image.id))
      await submit(document, [mapId, { r: true }])
      await context.shareDb.flushPendingSnapshots()
      expect(
        (await (await rest(`/images/${image.id}`)).json()).containsMaps
      ).toBeNull()
      const rowsAfter = await context.db
        .select()
        .from(schema.maps)
        .where(eq(schema.maps.imageId, image.id))
      expect(rowsAfter).toEqual(
        rowsBefore.map((row) => ({ ...row, latest: false }))
      )
      await submit(document, ['containsMaps', { i: false }])
      await context.shareDb.flushPendingSnapshots()
      expect(
        await context.db
          .select()
          .from(schema.maps)
          .where(eq(schema.maps.imageId, image.id))
      ).toEqual(rowsAfter)
    }
  )

  it('rejects a conflicting classification and map edit from separate clients', async () => {
    const image = unmappedImage()
    const classifier = await openDocument(image.id)
    const connection = context.shareDb.shareDb.connect()
    try {
      const mapper = await openDocument(image.id, connection)
      const map = await toDbMap3({
        ...fixtureMap,
        resource: { ...fixtureMap.resource, id: image.uri }
      })
      const results = await Promise.allSettled([
        submit(classifier, ['containsMaps', { i: false }]),
        submit(mapper, [map.id, { i: map }])
      ])
      expect(
        results.filter((result) => result.status === 'fulfilled')
      ).toHaveLength(1)
      await context.shareDb.flushPendingSnapshots()
      const [snapshot] = await context.db
        .select()
        .from(schema.snapshots)
        .where(
          and(
            eq(schema.snapshots.collection, 'images'),
            eq(schema.snapshots.docId, image.id)
          )
        )
      const document = DbImageDocumentSchema.parse(snapshot!.data)
      expect(
        (await (await rest(`/images/${image.id}`)).json()).containsMaps
      ).toBe(getImageDocumentContainsMaps(document))
      expect(context.shareDb.persistErrors).toBe(0)
    } finally {
      connection.close()
    }
  })

  it('flushes newer revisions submitted while an older projection is still running', async () => {
    const image = unmappedImage()
    const document = await openDocument(image.id)
    await context.shareDb.flushPendingSnapshots()
    await submit(document, ['containsMaps', { i: false }])
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const database = context.db as PgliteDb
    const transaction = database.transaction.bind(database)
    const spy = vi
      .spyOn(database, 'transaction')
      .mockImplementationOnce(
        async (...args: Parameters<typeof transaction>) => {
          started.resolve()
          await release.promise
          return transaction(...args)
        }
      )
    try {
      const flushing = context.shareDb.flushPendingSnapshots()
      await started.promise
      await submit(document, ['containsMaps', { r: false }])
      const flushingAgain = context.shareDb.flushPendingSnapshots()
      release.resolve()
      await Promise.all([flushing, flushingAgain])
      expect(context.shareDb.persistErrors).toBe(0)
      expect(context.shareDb.persistEntries.size).toBe(0)
      expect(
        (await (await rest(`/images/${image.id}`)).json()).containsMaps
      ).toBeNull()
    } finally {
      release.resolve()
      spy.mockRestore()
    }
  })

  it('preserves classification when refreshing image and manifest metadata', async () => {
    const image = unmappedImage()
    const manifest = await imageManifest(image.canvasId)
    await classify(image.id)
    vi.stubGlobal('fetch', async (url: string) =>
      Response.json(await getIiifFixtureJson(url))
    )
    for (const task of [
      {
        resourceType: 'image',
        expectedId: image.id,
        url: `${image.uri}/info.json`
      },
      { resourceType: 'manifest', expectedId: manifest.id, url: manifest.uri }
    ] as const) {
      await importResource(context.db, { type: 'import', ...task })
      expect(
        (await (await rest(`/images/${image.id}`)).json()).containsMaps
      ).toBe(false)
    }
  })

  it('backfills existing mapped images while leaving unknown images unclassified', async () => {
    // Recreate the pre-migration schema in this isolated database with existing maps.
    await context.client.exec(
      'ALTER TABLE iiif.images DROP COLUMN contains_maps'
    )
    const migration = await readFile(
      new URL(
        '../../../packages/db/drizzle/20261205205444_narrow_the_santerians/migration.sql',
        import.meta.url
      ),
      'utf8'
    )
    await context.client.exec(migration)
    const beforeBackfill = await context.db.select().from(schema.images)
    expect(beforeBackfill.every((image) => image.containsMaps === null)).toBe(
      true
    )
    // Simulate a first map saved by an old Live writer after schema deployment.
    const lateImage = unmappedImage()
    const [existingMap] = await context.db.select().from(schema.maps).limit(1)
    await context.db.insert(schema.maps).values({
      ...existingMap!,
      id: 'rollout-map',
      checksum: 'rollout-map',
      imageId: lateImage.id,
      latest: true
    })
    // Preserve a classification written by a new Live writer before backfill.
    const classifiedId = context.seedCatalog!.maps[0].imageId
    await context.db
      .update(schema.images)
      .set({ containsMaps: false })
      .where(eq(schema.images.id, classifiedId))
    const backfill = await readFile(
      new URL(
        '../../../packages/db/scripts/backfill-image-contains-maps.sql',
        import.meta.url
      ),
      'utf8'
    )
    await context.client.exec(backfill)
    await context.client.exec(backfill)
    const images = await context.db.select().from(schema.images)
    for (const image of images) {
      const mapped = context.seedCatalog!.maps.some(
        (map) => map.imageId === image.id
      )
      expect(image.containsMaps, image.id).toBe(
        image.id === classifiedId
          ? false
          : mapped || image.id === lateImage.id
            ? true
            : null
      )
    }
  })
})
