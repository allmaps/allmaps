import { rm } from 'node:fs/promises'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { parseAnnotation } from '@allmaps/annotation'
import { toDbMap3 } from '@allmaps/api-shared'
import { schema } from '@allmaps/db/schema'

import {
  createTestContext,
  createPersistentTestContext,
  type TestContext
} from './helpers/context.ts'
import {
  createSeedFixtures,
  type SeedCatalog,
  getSeedSummary,
  seedDemoData
} from '@allmaps/tools-seed'

describe('Connected demo seed data', () => {
  let context: TestContext
  let catalog: SeedCatalog

  beforeAll(async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        throw new Error('Seeding and reading fixtures must not use the network')
      })
    )
    context = await createTestContext({ seed: 'demo' })
    catalog = context.seedCatalog!
  })

  afterAll(async () => {
    try {
      await context?.close()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  const rest = (path: string, init?: RequestInit) =>
    context.rest.handle(
      new Request(`${context.env.PUBLIC_REST_BASE_URL}${path}`, init)
    )
  async function login(slug: string) {
    const response = await rest(`/__dev/login/${slug}`, { method: 'POST' })
    expect(response.status).toBe(200)
    return {
      Cookie: response.headers
        .getSetCookie()
        .map((cookie) => cookie.split(';')[0])
        .join('; ')
    }
  }

  it('reports map and canvas counts from indexed manifest relationships', async () => {
    const firstManifest = catalog.manifests[0]
    const unmappedManifest = catalog.manifests[3]
    const unmappedCanvasId = catalog.images[3].canvasId
    const path = '/manifests/' + firstManifest.id + '/georeferenced'
    const summary = async (resourcePath = path) => {
      const response = await rest(resourcePath)
      expect(response.status).toBe(200)
      return await response.json()
    }
    const [publishedMap] = await context.db
      .select({ updatedAt: schema.maps.updatedAt })
      .from(schema.maps)
      .where(
        and(
          eq(schema.maps.id, catalog.maps[0].id),
          eq(schema.maps.latest, true)
        )
      )
    const georeferencingUpdatedAt = publishedMap.updatedAt.toISOString()
    const fullSummary = {
      mapCount: 1,
      georeferencedMapCount: 1,
      georeferencingUpdatedAt,
      canvasCount: 1,
      georeferencedCanvasCount: 1
    }
    const [first] = await context.db
      .select()
      .from(schema.manifests)
      .where(eq(schema.manifests.id, firstManifest.id))

    // The seed has several historical map versions, which count only once.
    expect(await summary()).toEqual(fullSummary)
    await context.db.insert(schema.manifestsToCanvases).values({
      manifestId: firstManifest.id,
      canvasId: unmappedCanvasId
    })

    try {
      const partialSummary = {
        ...fullSummary,
        canvasCount: 2
      }
      // Membership comes from indexed links even if stored JSON differs.
      expect(await summary()).toEqual(partialSummary)

      await context.db
        .update(schema.manifests)
        .set({ data: null })
        .where(eq(schema.manifests.id, firstManifest.id))
      expect(await summary()).toEqual(partialSummary)

      // A second canvas reusing an image counts its maps once.
      await context.db.insert(schema.canvasesToImages).values({
        canvasId: unmappedCanvasId,
        imageId: catalog.images[0].id
      })
      expect(await summary()).toEqual({
        ...fullSummary,
        canvasCount: 2,
        georeferencedCanvasCount: 2
      })
    } finally {
      await context.db
        .delete(schema.canvasesToImages)
        .where(
          and(
            eq(schema.canvasesToImages.canvasId, unmappedCanvasId),
            eq(schema.canvasesToImages.imageId, catalog.images[0].id)
          )
        )
      await context.db
        .update(schema.manifests)
        .set({ data: first.data })
        .where(eq(schema.manifests.id, firstManifest.id))
      await context.db
        .delete(schema.manifestsToCanvases)
        .where(
          and(
            eq(schema.manifestsToCanvases.manifestId, firstManifest.id),
            eq(schema.manifestsToCanvases.canvasId, unmappedCanvasId)
          )
        )
    }

    expect(
      await summary('/manifests/' + unmappedManifest.id + '/georeferenced')
    ).toEqual({
      mapCount: 0,
      georeferencedMapCount: 0,
      georeferencingUpdatedAt: null,
      canvasCount: 1,
      georeferencedCanvasCount: 0
    })
    expect(
      await summary('/images/' + catalog.images[0].id + '/georeferenced')
    ).toEqual({
      georeferenced: true,
      mapCount: 1,
      georeferencedMapCount: 1,
      georeferencingUpdatedAt
    })
    expect(
      await summary('/images/' + catalog.images[3].id + '/georeferenced')
    ).toEqual({
      georeferenced: false,
      mapCount: 0,
      georeferencedMapCount: 0,
      georeferencingUpdatedAt: null
    })
    expect(await summary('/images/0000000000000000/georeferenced')).toEqual({
      georeferenced: false,
      mapCount: 0,
      georeferencedMapCount: 0,
      georeferencingUpdatedAt: null
    })
    expect(await summary('/manifests/0000000000000000/georeferenced')).toEqual({
      mapCount: 0,
      georeferencedMapCount: 0,
      georeferencingUpdatedAt: null,
      canvasCount: null,
      georeferencedCanvasCount: 0
    })

    // Known manifests with no indexed canvases have empty coverage.
    await context.db
      .delete(schema.manifestsToCanvases)
      .where(eq(schema.manifestsToCanvases.manifestId, unmappedManifest.id))
    try {
      expect(
        await summary('/manifests/' + unmappedManifest.id + '/georeferenced')
      ).toEqual({
        mapCount: 0,
        georeferencedMapCount: 0,
        georeferencingUpdatedAt: null,
        canvasCount: 0,
        georeferencedCanvasCount: 0
      })
    } finally {
      await context.db.insert(schema.manifestsToCanvases).values({
        manifestId: unmappedManifest.id,
        canvasId: unmappedCanvasId
      })
    }
  })

  it('counts unfinished maps separately from published maps', async () => {
    const draftId = 'summary-draft-map'
    const firstMap = catalog.maps[0]
    const [publishedMap] = await context.db
      .select({ updatedAt: schema.maps.updatedAt })
      .from(schema.maps)
      .where(and(eq(schema.maps.id, firstMap.id), eq(schema.maps.latest, true)))
    const georeferencingUpdatedAt = publishedMap.updatedAt.toISOString()
    await context.client.query(
      `INSERT INTO maps (
        id, image_id, checksum, image_checksum, version, latest, data, resource_mask
      )
      SELECT $1, image_id, checksum, image_checksum, 1, true, data, resource_mask
      FROM maps WHERE id = $2 AND latest`,
      [draftId, firstMap.id]
    )

    try {
      const image = await rest('/images/' + firstMap.imageId + '/georeferenced')
      expect(await image.json()).toEqual({
        georeferenced: true,
        mapCount: 2,
        georeferencedMapCount: 1,
        georeferencingUpdatedAt
      })
      const manifest = await rest(
        '/manifests/' + catalog.manifests[0].id + '/georeferenced'
      )
      expect(await manifest.json()).toEqual({
        mapCount: 2,
        georeferencedMapCount: 1,
        georeferencingUpdatedAt,
        canvasCount: 1,
        georeferencedCanvasCount: 1
      })

      await context.db
        .update(schema.maps)
        .set({ archived: true })
        .where(eq(schema.maps.id, firstMap.id))
      const unfinished = await rest(
        '/images/' + firstMap.imageId + '/georeferenced'
      )
      expect(await unfinished.json()).toEqual({
        georeferenced: false,
        mapCount: 1,
        georeferencedMapCount: 0,
        georeferencingUpdatedAt: null
      })
    } finally {
      await context.db.delete(schema.maps).where(eq(schema.maps.id, draftId))
      await context.db
        .update(schema.maps)
        .set({ archived: false })
        .where(eq(schema.maps.id, firstMap.id))
    }
  })

  it.each(['/users', '/organizations'])(
    '%s serves the same ascending names with and without a cursor',
    async (path) => {
      const headers = await login('local-admin')
      const names = async (url: string) => {
        const response = await rest(url, { headers })
        expect(response.status).toBe(200)
        const rows: { name: string }[] = await response.json()
        return rows.map(({ name }) => name)
      }
      const ordinary = await names(path)
      expect(ordinary.length).toBeGreaterThan(1)
      expect(ordinary).toEqual([...ordinary].sort())
      expect(await names(path + '?cursor=*&limit=1')).toEqual(
        ordinary.slice(0, 1)
      )
      expect(await names(path + '?dir=desc')).toEqual([...ordinary].reverse())
    }
  )

  it('filters organizations by exact domain and returns API URL IDs', async () => {
    const [paid, unpaid] = catalog.organizations
    const lookup = async (domain: string, plan?: string) => {
      const query = new URLSearchParams({ domain })
      if (plan) query.set('plan', plan)
      const response = await rest('/organizations?' + query)
      expect(response.status).toBe(200)
      return await response.json()
    }

    for (const organization of [paid, unpaid]) {
      const result = await lookup(organization.domain.toUpperCase())
      expect(result).toMatchObject([
        {
          id: `${context.env.PUBLIC_REST_BASE_URL}/organizations/${organization.id}`,
          name: organization.name,
          logo: null,
          plan: organization.plan,
          domains: [organization.domain]
        }
      ])
      expect(result[0]).not.toHaveProperty('users')
    }

    expect(await lookup('sub.' + paid.domain)).toEqual([])
    expect(await lookup(paid.domain, 'supporter')).toEqual([])
    expect((await rest('/organizations?domain=bad%2Fpath')).status).toBe(400)

    const geojson = await rest('/organizations.geojson?domain=' + paid.domain)
    expect(geojson.status).toBe(200)
    expect(await geojson.json()).toMatchObject({
      type: 'FeatureCollection',
      features: [
        {
          properties: {
            id: `${context.env.PUBLIC_REST_BASE_URL}/organizations/${paid.id}`
          }
        }
      ]
    })
  })

  it('exposes memberships to the member while keeping public organization details public', async () => {
    const user = catalog.users.find((user) => user.slug === 'local-member')!
    const headers = await login(user.slug)
    const response = await rest(`/users/${user.id}`, { headers })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.organizations).toHaveLength(2)
    expect(
      result.organizations
        .map((membership: { userRole: string }) => membership.userRole)
        .sort()
    ).toEqual(['member', 'owner'])

    const publicOrganization = await rest(
      `/organizations/${catalog.organizations[0].id}`
    )
    expect(publicOrganization.status).toBe(200)
    expect(await publicOrganization.json()).not.toHaveProperty('users')
    const memberOrganization = await rest(
      `/organizations/${catalog.organizations[0].id}`,
      { headers }
    )
    expect(memberOrganization.status).toBe(200)
    expect((await memberOrganization.json()).users).toHaveLength(3)
  })

  it('replays ShareDB operations to recover every historical snapshot', async () => {
    const fixtures = await createSeedFixtures()
    const map = fixtures.maps[0]
    for (let version = 1; version <= map.stages.length; version++) {
      const snapshot = await new Promise<{ v: number; data: unknown }>(
        (resolve, reject) => {
          context.shareDb.connection.fetchSnapshot(
            'images',
            map.resource.id,
            version,
            (error, snapshot) => {
              if (error) reject(error)
              else resolve({ v: snapshot.v, data: snapshot.data })
            }
          )
        }
      )
      expect(snapshot.v).toBe(version)
      const expectedMap = await toDbMap3({
        ...map.stages[version - 1],
        id: map.id
      })
      expect(snapshot.data).toEqual(
        JSON.parse(JSON.stringify({ [map.id]: expectedMap }))
      )
    }
    const response = await rest(`/maps/${map.id}/versions`)
    expect(response.status).toBe(200)
    const versions = await response.json()
    expect(versions).toHaveLength(3)
    for (const version of versions) {
      const historical = await context.annotations.handle(
        new Request(version.version)
      )
      expect(historical.status).toBe(200)
      expect(parseAnnotation(await historical.json())).toHaveLength(1)
    }
  })

  it('preserves an older seed database and asks for a fresh directory', async () => {
    const before = await getSeedSummary(context.client, catalog)
    await context.client.query(
      'INSERT INTO drizzle.__allmaps_seeds (name) VALUES ($1)',
      ['allmaps-demo-v1']
    )
    try {
      await expect(seedDemoData(context)).rejects.toThrow('PGLITE_DATA_DIR')
      expect(await getSeedSummary(context.client, catalog)).toEqual(before)
    } finally {
      await context.client.query(
        'DELETE FROM drizzle.__allmaps_seeds WHERE name = $1',
        ['allmaps-demo-v1']
      )
    }
  })
})

it('preserves local map and user edits when a seeded database reopens', async () => {
  const { dataDir, context: initial } = await createPersistentTestContext(
    'seed-',
    'demo'
  )
  let context: TestContext | undefined = initial
  try {
    const catalog = context.seedCatalog!
    const fixtures = await createSeedFixtures()
    const editedMap = structuredClone(fixtures.maps[0].stages.at(-1)!)
    editedMap.resourceMask = [
      [40, 40],
      [960, 40],
      [960, 960],
      [40, 960]
    ]
    await context.shareDb.updateMap(catalog.maps[0].id, editedMap)
    await context.shareDb.flushPendingSnapshots()
    await context.db
      .update(schema.users)
      .set({ fullName: 'Locally edited user' })
      .where(eq(schema.users.id, catalog.users[0].id))
    const before = await getSeedSummary(context.client, catalog)
    expect(before).toMatchObject({ maps: 3, map_versions: 7, operations: 7 })
    await context.close()
    context = undefined

    context = await createTestContext({ dataDir, seed: 'demo' })
    expect(await getSeedSummary(context.client, catalog)).toEqual(before)
    const [user] = await context.db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, catalog.users[0].id))
    expect(user.fullName).toBe('Locally edited user')
    const response = await context.rest.handle(
      new Request(
        `${context.env.PUBLIC_REST_BASE_URL}/maps/${catalog.maps[0].id}`
      )
    )
    expect(response.status).toBe(200)
    expect((await response.json()).resourceMask).toEqual(editedMap.resourceMask)

    // Simulate a missing completion marker after interrupted seeding. Existing
    // records and newer ShareDB versions must still be preserved.
    await context.client.query('DELETE FROM drizzle.__allmaps_seeds')
    await seedDemoData(context)
    expect(await getSeedSummary(context.client, catalog)).toEqual(before)
    expect(await context.db.select().from(schema.listItems)).toHaveLength(6)
  } finally {
    await context?.close()
    await rm(dataDir, { recursive: true, force: true })
  }
})
