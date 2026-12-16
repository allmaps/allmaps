import { describe, it, expect } from 'vitest'
import { eq } from 'drizzle-orm'
import { schema } from '@allmaps/db'
import {
  queryStatistics,
  queryStatisticsDomains,
  queryStatisticsOrganizations,
  queryStatisticsHistory,
  refreshDailyStatistics
} from '@allmaps/api-shared/db'
import { createTestContext } from './helpers/context.ts'

describe('statistics', () => {
  it('sums activity but only uses the last measured day in each period', async () => {
    const context = await createTestContext()
    try {
      const { db } = context
      const domain = 'example.org'
      const measuredAt = '2025-01-03T22:00:00.000Z'
      await db.insert(schema.statisticsDaily).values([
        { domain, day: '2024-12-31', imagesAdded: 7 },
        {
          domain: '',
          day: '2025-01-01',
          snapshotAt: new Date('2025-01-01T22:00:00Z')
        },
        { domain: '', day: '2025-01-03', snapshotAt: new Date(measuredAt) },
        { domain: '', day: '2025-01-04', mapsAdded: 0 },
        {
          domain,
          day: '2025-01-01',
          imagesAdded: 1,
          images: 20,
          maps: 9,
          georeferencedImages: 8,
          snapshotAt: new Date('2025-01-01T22:00:00Z')
        },
        {
          domain,
          day: '2025-01-03',
          imagesAdded: 2,
          images: 10,
          maps: 4,
          georeferencedImages: 3,
          manifests: 2,
          imagesWithoutManifest: 1,
          snapshotAt: new Date(measuredAt)
        },
        { domain: 'other.example', day: '2025-01-03', imagesAdded: 3 },
        {
          domain,
          day: '2025-01-04',
          mapsAdded: 5,
          imagesFirstGeoreferenced: 2
        },
        { domain, day: '2025-01-05', imagesAdded: 100 }
      ])
      const range = { from: '2024-12-31', through: '2025-01-04' }
      const totals = { images: 10, maps: 4, georeferencedImages: 3, measuredAt }
      expect(await queryStatistics(db)).toMatchObject(totals)
      expect(await queryStatisticsOrganizations(db)).toMatchObject({
        measuredAt,
        organizations: [{ id: null, images: 10, maps: 4 }]
      })
      for (const interval of ['month', 'year'] as const) {
        const { periods } = await queryStatisticsHistory(db, {
          ...range,
          interval
        })
        expect(periods).toHaveLength(2)
        expect(periods[0]).toMatchObject({
          imagesAdded: 7,
          images: null,
          maps: null,
          stockDay: null,
          measuredAt: null,
          georeferencedPercentage: null,
          availableDays: 1
        })
        expect(periods[1]).toMatchObject({
          ...totals,
          period: '2025-01-01',
          stockDay: '2025-01-03',
          availableDays: 3,
          imagesAdded: 6,
          mapsAdded: 5,
          imagesFirstGeoreferenced: 2,
          manifests: 2,
          imagesWithoutManifest: 1,
          ungeoreferencedImages: 7,
          georeferencedPercentage: 30
        })
      }
      const week = await queryStatisticsHistory(db, {
        ...range,
        interval: 'week'
      })
      expect(week.periods).toMatchObject([
        {
          ...totals,
          period: '2024-12-30',
          imagesAdded: 13,
          availableDays: 4
        }
      ])
      const day = await queryStatisticsHistory(db, {
        ...range,
        from: '2025-01-04',
        interval: 'day'
      })
      expect(day.periods).toMatchObject([
        { period: '2025-01-04', mapsAdded: 5, images: null }
      ])
    } finally {
      await context.close()
    }
  })

  it('lists only active hosts from the latest measured day and counts each resource on its own host', async () => {
    const context = await createTestContext()
    try {
      const { db } = context
      const day = '2025-01-03'
      const snapshotAt = new Date('2025-01-03T22:00:00Z')
      const sample = {
        day,
        snapshotAt,
        images: 0,
        maps: 0,
        manifests: 0,
        georeferencedImages: 0
      }
      await db.insert(schema.statisticsDaily).values([
        { ...sample, domain: '', images: 1 },
        {
          ...sample,
          domain: 'both.example',
          images: 8,
          maps: 9,
          georeferencedImages: 2,
          manifests: 3
        },
        { ...sample, domain: 'catalog.example', manifests: 6 },
        { ...sample, domain: 'images.example', images: 2 },
        { ...sample, domain: 'gone.example' },
        { ...sample, domain: 'old.example', day: '2025-01-02', images: 12 },
        { day, domain: 'activity.example', imagesAdded: 2 },
        { day: '2025-01-04', domain: '', imagesAdded: 1 }
      ])
      // Images without a domain count globally but have no directory entry.
      expect(await queryStatistics(db)).toMatchObject({
        measuredAt: snapshotAt.toISOString(),
        images: 11,
        manifests: 9
      })
      expect(await queryStatisticsDomains(db)).toEqual({
        measuredAt: snapshotAt.toISOString(),
        domains: [
          {
            domain: 'both.example',
            organization: null,
            images: 8,
            maps: 9,
            manifests: 3,
            georeferencedPercentage: 25
          },
          {
            domain: 'catalog.example',
            organization: null,
            images: 0,
            maps: 0,
            manifests: 6,
            georeferencedPercentage: null
          },
          {
            domain: 'images.example',
            organization: null,
            images: 2,
            maps: 0,
            manifests: 0,
            georeferencedPercentage: 0
          }
        ]
      })
      await db.insert(schema.statisticsDaily).values({
        ...sample,
        domain: '',
        day: '2025-01-05',
        snapshotAt: new Date('2025-01-05T22:00:00Z')
      })
      expect((await queryStatisticsDomains(db)).domains).toEqual([])
    } finally {
      await context.close()
    }
  })

  it('restricts access and updates counts when domains or archives change', async () => {
    const context = await createTestContext({ seed: 'demo' })
    try {
      const request = (path: string, headers?: HeadersInit, method = 'GET') =>
        context.rest.handle(
          new Request(`${context.env.PUBLIC_REST_BASE_URL}${path}`, {
            headers,
            method
          })
        )
      const login = async (slug: string) => {
        const response = await request(
          `/__dev/login/${slug}`,
          undefined,
          'POST'
        )
        expect(response.status).toBe(200)
        return {
          Cookie: response.headers
            .getSetCookie()
            .map((cookie) => cookie.split(';')[0])
            .join('; ')
        }
      }
      const [org] = await context.db
        .select()
        .from(schema.organizations)
        .where(eq(schema.organizations.slug, 'demo-amsterdam'))
      expect((await request('/statistics')).status).toBe(401)
      const admin = await login('local-admin')
      expect((await request('/statistics', admin)).status).toBe(503)
      expect((await request('/statistics/domains', admin)).status).toBe(503)
      expect((await request('/statistics/organizations', admin)).status).toBe(
        503
      )
      await refreshDailyStatistics(context.db)
      const member = await login('local-member')
      const visitor = await login('local-visitor')
      expect(
        await (await request('/statistics/scopes', visitor)).json()
      ).toEqual([])
      expect(
        await (await request('/statistics/scopes', member)).json()
      ).toContainEqual({ id: org.id, name: org.name })
      const path = `/organizations/${org.id}/statistics`
      expect((await request('/statistics', admin)).status).toBe(200)
      expect((await request('/statistics', member)).status).toBe(403)
      expect((await request('/statistics/organizations')).status).toBe(401)
      expect((await request('/statistics/organizations', member)).status).toBe(
        403
      )
      await context.db
        .update(schema.organizations)
        .set({ plan: 'innovator' })
        .where(eq(schema.organizations.id, org.id))
      expect((await request('/statistics/domains')).status).toBe(401)
      expect((await request('/statistics/domains', member)).status).toBe(403)
      const domains = await request('/statistics/domains', admin)
      expect(domains.status).toBe(200)
      expect(domains.headers.get('Cache-Control')).toBe('private, no-store')
      expect((await domains.json()).domains).toContainEqual(
        expect.objectContaining({
          domain: 'localhost',
          organization: { id: org.id, name: org.name }
        })
      )
      const distributionResponse = await request(
        '/statistics/organizations',
        admin
      )
      expect(distributionResponse.status).toBe(200)
      expect(distributionResponse.headers.get('Cache-Control')).toBe(
        'private, no-store'
      )
      const distribution = await queryStatisticsOrganizations(context.db)
      expect(
        distribution.organizations.find((row) => row.id === org.id)?.plan
      ).toBe('innovator')
      const global = await queryStatistics(context.db)
      for (const metric of ['images', 'maps', 'georeferencedImages'] as const) {
        expect(
          distribution.organizations.reduce((sum, row) => sum + row[metric], 0)
        ).toBe(global[metric])
      }
      expect(
        distribution.organizations.find((row) => row.id === org.id)?.images
      ).toBeGreaterThan(0)

      expect((await request(path, member)).status).toBe(200)
      expect((await request(path, visitor)).status).toBe(403)
      const historyPath = `${path}/history?from=2025-01-01&through=2025-12-31&interval=week`
      expect((await request(path)).status).toBe(401)
      expect((await request(historyPath)).status).toBe(401)
      expect((await request(historyPath, member)).status).toBe(200)
      const today = global.measuredAt.slice(0, 10)
      const currentDay = `/history?from=${today}&through=${today}&interval=day`
      const memberHistory = await request(path + currentDay, member)
      expect(memberHistory.headers.get('Cache-Control')).toBe(
        'private, no-store'
      )
      expect(await memberHistory.json()).toMatchObject({
        periods: [
          {
            period: today,
            images: distribution.organizations.find((row) => row.id === org.id)
              ?.images
          }
        ]
      })
      expect(
        await (await request('/statistics' + currentDay, admin)).json()
      ).toMatchObject({
        periods: [{ period: today, images: global.images }]
      })
      expect((await request(historyPath, visitor)).status).toBe(403)
      expect(
        (
          await request(
            '/statistics/history?from=2025-01-01&through=2025-12-31&interval=week',
            member
          )
        ).status
      ).toBe(403)
      expect(
        (
          await request(
            `${path}/history?from=2025-02-30&through=2025-12-31&interval=day`,
            admin
          )
        ).status
      ).toBe(400)
      for (const query of [
        'from=2025-03-01&through=2025-02-28&interval=day',
        'from=2001-01-01&through=2025-01-01&interval=week',
        'from=0000-01-01&through=0001-01-01&interval=month'
      ]) {
        expect(
          (await request('/statistics/history?' + query, admin)).status
        ).toBe(400)
      }
      const response = await request(path, admin)
      expect(response.headers.get('Cache-Control')).toBe('private, no-store')
      const stats = await response.json()
      expect(stats.images).toBeGreaterThan(0)
      expect(stats.georeferencedImages).toBeLessThanOrEqual(stats.images)
      expect(stats.georeferencedPercentage).toBeGreaterThanOrEqual(0)
      expect(stats.georeferencedPercentage).toBeLessThanOrEqual(100)
      await context.db
        .update(schema.users)
        .set({ role: 'collaborator' })
        .where(eq(schema.users.slug, 'local-visitor'))
      const collaborator = await login('local-visitor')
      expect((await request('/statistics', collaborator)).status).toBe(200)
      expect((await request('/statistics/domains', collaborator)).status).toBe(
        200
      )
      expect((await request(path, collaborator)).status).toBe(200)
      expect((await request(historyPath, collaborator)).status).toBe(200)
      expect(
        (await request('/statistics/organizations', collaborator)).status
      ).toBe(200)
      expect(
        (await request('/organizations/0000000000000000/statistics', admin))
          .status
      ).toBe(404)
      const before = await queryStatistics(context.db, org.id)
      const [image] = await context.db
        .select()
        .from(schema.images)
        .where(eq(schema.images.domain, 'localhost'))
        .limit(1)
      await context.db
        .update(schema.images)
        .set({ archived: true })
        .where(eq(schema.images.id, image.id))
      expect((await queryStatistics(context.db, org.id)).images).toBe(
        before.images
      )
      await refreshDailyStatistics(context.db)
      const after = await queryStatistics(context.db, org.id)
      expect(after.images).toBe(before.images - 1)
      expect(after.maps).toBeLessThanOrEqual(before.maps)
      await context.db
        .delete(schema.organizationUrls)
        .where(eq(schema.organizationUrls.organizationId, org.id))
      const directory = await queryStatisticsDomains(context.db)
      expect(
        directory.domains.find((row) => row.domain === 'localhost')
          ?.organization
      ).toBeNull()
      const empty = await queryStatistics(context.db, org.id)
      expect(
        await (await request(path + currentDay, member)).json()
      ).toMatchObject({ periods: [] })
      expect(empty.images).toBe(0)
      expect(empty.manifests).toBe(0)
      expect(empty.georeferencedPercentage).toBeNull()
      const reassigned = await queryStatisticsOrganizations(context.db)
      expect(reassigned.organizations.some((row) => row.id === org.id)).toBe(
        false
      )
      expect(
        reassigned.organizations.find((row) => row.id === null)?.images
      ).toBeGreaterThan(0)
      expect(
        reassigned.organizations.reduce((sum, row) => sum + row.images, 0)
      ).toBe((await queryStatistics(context.db)).images)
    } finally {
      await context.close()
    }
  })
})
