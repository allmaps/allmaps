import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { schema } from '@allmaps/db'

import { createTestContext, type TestContext } from './helpers/context.ts'
import { fixtureMap } from './fixtures/map.ts'

describe('APIs with embedded PostgreSQL and PostGIS', () => {
  let context: TestContext

  beforeAll(async () => {
    // Unexpected network access fails the suite. Database calls and handler
    // requests below use the real embedded database, not mocked responses.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        throw new Error('API tests must not make network requests')
      })
    )
    context = await createTestContext({ seed: 'map' })
  })

  afterAll(async () => {
    try {
      await context?.close()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  async function rest(path: string, init?: RequestInit) {
    return context.rest.handle(
      new Request(`${context.env.PUBLIC_REST_BASE_URL}${path}`, init)
    )
  }

  it('computes the real PostGIS geography area and generated scale', async () => {
    const result = await context.client.query<{
      area: number
      scale: number
      expected_area: number
      expected_scale: number
      srid: number
    }>(`SELECT area, scale, ST_SRID(geo_mask) AS srid,
      ST_Area(geo_mask::geography) AS expected_area,
      sqrt(ST_Area(resource_mask) / ST_Area(geo_mask::geography)) AS expected_scale
      FROM maps WHERE latest`)
    const map = result.rows[0]
    expect(map.srid).toBe(4326)
    expect(map.area).toBeGreaterThan(700000)
    expect(map.area).toBeLessThan(800000)
    expect(map.area).toBeCloseTo(map.expected_area, 5)
    expect(map.scale).toBeCloseTo(map.expected_scale, 8)
  })

  it.each([
    ['intersects', [52.375, 4.895], 1],
    ['intersects', [40, -74], 0],
    ['intersects', [52.374, 4.894, 52.376, 4.896], 1],
    ['containedBy', [52.374, 4.894, 52.376, 4.896], 0]
  ])('filters %s=%j with PostGIS', async (parameter, coordinates, count) => {
    const query = new URLSearchParams()
    for (const coordinate of coordinates) {
      query.append(parameter, String(coordinate))
    }
    const response = await rest(`/maps?${query}`)
    expect(response.status).toBe(200)
    expect(await response.json()).toHaveLength(count)
  })

  it('filters canvases by current maps independently of image organization', async () => {
    const { db, env } = context
    const organizationId = 'canvas-image-owner'
    const mappedOrganizationId = 'mapped-image-owner'
    const unmappedImageId = 'f000000000000001'
    const mappedCanvasId = '1000000000000001'
    const unmappedCanvasId = '1000000000000002'
    const mixedCanvasId = '1000000000000003'
    const mappedImage = await db.query.maps.findFirst({
      columns: { imageId: true },
      where: { latest: true }
    })

    await db.insert(schema.organizations).values(
      [organizationId, mappedOrganizationId].map((id) => ({
        id,
        name: id,
        slug: id,
        createdAt: new Date()
      }))
    )
    await db.insert(schema.organizationUrls).values([
      { organizationId, url: 'unmapped.example', type: 'domain' },
      {
        organizationId: mappedOrganizationId,
        url: new URL(fixtureMap.resource.id).hostname,
        type: 'domain'
      }
    ])
    await db.insert(schema.images).values({
      id: unmappedImageId,
      uri: 'https://unmapped.example/iiif/sheet'
    })
    await db.insert(schema.canvases).values(
      [mappedCanvasId, unmappedCanvasId, mixedCanvasId].map((id) => ({
        id,
        uri: `https://fixtures.allmaps.test/canvases/${id}`,
        width: 1000,
        height: 1000
      }))
    )
    await db.insert(schema.canvasesToImages).values([
      { canvasId: mappedCanvasId, imageId: mappedImage!.imageId },
      { canvasId: unmappedCanvasId, imageId: unmappedImageId },
      { canvasId: mixedCanvasId, imageId: mappedImage!.imageId },
      { canvasId: mixedCanvasId, imageId: unmappedImageId }
    ])

    async function expectCanvasIds(path: string, expectedIds: string[]) {
      const response = await rest(path)
      expect(response.status, path).toBe(200)
      const canvases: { id: string }[] = await response.json()
      expect(canvases.map(({ id }) => id).sort(), path).toEqual(
        expectedIds
          .map((id) => `${env.PUBLIC_REST_BASE_URL}/canvases/${id}`)
          .sort()
      )
    }

    await expectCanvasIds('/canvases?georeferenced=true', [
      mappedCanvasId,
      mixedCanvasId
    ])
    await expectCanvasIds('/canvases/random?georeferenced=true&limit=10', [
      mappedCanvasId,
      mixedCanvasId
    ])
    await expectCanvasIds('/canvases?georeferenced=false', [unmappedCanvasId])
    expect(
      (await rest(`/canvases/${unmappedCanvasId}?georeferenced=true`)).status
    ).toBe(404)

    const organizationCanvases = `/organizations/${organizationId}/canvases`
    await expectCanvasIds(organizationCanvases + '?georeferenced=true', [
      mixedCanvasId
    ])
    await expectCanvasIds(organizationCanvases + '?georeferenced=false', [
      unmappedCanvasId
    ])
  })
})
