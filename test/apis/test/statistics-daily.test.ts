import { describe, it, expect } from 'vitest'
import { and, eq, sql } from 'drizzle-orm'
import { schema } from '@allmaps/db'
import {
  backfillDailyStatistics,
  refreshDailyStatistics
} from '@allmaps/api-shared/db'
import { createTestContext } from './helpers/context.ts'

describe('daily domain statistics', () => {
  it('backfills retained events idempotently without inventing stocks or counting versions twice', async () => {
    const context = await createTestContext({ seed: 'map' })
    try {
      const day = '2025-01-01'
      await context.db
        .update(schema.images)
        .set({ createdAt: new Date(`${day}T23:30:00Z`) })
      await context.db
        .update(schema.maps)
        .set({ createdAt: new Date(`${day}T23:45:00Z`) })
      // A later retained version must not count as another new map or image.
      await context.db
        .execute(sql`INSERT INTO maps (id, image_id, checksum, image_checksum, version, latest, archived, created_at, updated_at, data, resource_mask, geo_mask)
        SELECT id, image_id, checksum || '-old', image_checksum, version + 100, false, false,
          '2025-01-02T01:00:00Z'::timestamptz, updated_at, data, resource_mask, geo_mask FROM maps LIMIT 1`)
      await backfillDailyStatistics(context.db, day, '2025-01-03')
      await backfillDailyStatistics(context.db, day, '2025-01-03')
      const [image] = await context.db.select().from(schema.images)
      const table = schema.statisticsDaily
      const domainRows = () =>
        context.db
          .select()
          .from(table)
          .where(eq(table.domain, image.domain!))
          .orderBy(table.day)
      const rows = await domainRows()
      expect(rows).toHaveLength(3)
      expect(rows[0]).toMatchObject({
        day,
        imagesAdded: 1,
        mapsAdded: 1,
        imagesFirstGeoreferenced: 1,
        images: null,
        maps: null,
        snapshotAt: null
      })
      expect(rows[1]).toMatchObject({
        imagesAdded: 0,
        mapsAdded: 0,
        imagesFirstGeoreferenced: 0
      })
      await refreshDailyStatistics(context.db)
      const sample = (await domainRows()).at(-1)!
      expect(sample).toMatchObject({
        images: 1,
        maps: 1,
        georeferencedImages: 1,
        imagesWithoutManifest: 1
      })
      expect(sample.snapshotAt?.toISOString().slice(0, 10)).toBe(sample.day)
      await backfillDailyStatistics(context.db, sample.day, sample.day)
      expect((await domainRows()).at(-1)).toMatchObject({
        snapshotAt: sample.snapshotAt,
        images: 1,
        maps: 1
      })
      await context.db.update(schema.images).set({ archived: true })
      await refreshDailyStatistics(context.db)
      expect((await domainRows()).at(-1)).toMatchObject({
        images: 0,
        maps: 0,
        georeferencedImages: 0
      })
      await expect(
        backfillDailyStatistics(context.db, '2025-02-30', day)
      ).rejects.toThrow('valid date')
    } finally {
      await context.close()
    }
  })

  it('lets --from extend the refresh range while preserving outage catch-up', async () => {
    const context = await createTestContext({ seed: 'map' })
    try {
      const now = new Date()
      const daysAgo = (days: number) => {
        const date = new Date(now)
        date.setUTCDate(date.getUTCDate() - days)
        return date.toISOString().slice(0, 10)
      }
      const lastSample = daysAgo(3)
      const missedDay = daysAgo(2)
      const [image] = await context.db
        .update(schema.images)
        .set({ createdAt: new Date(missedDay) })
        .returning()
      const table = schema.statisticsDaily
      await context.db.insert(table).values({
        domain: image.domain!,
        day: lastSample,
        snapshotAt: new Date(lastSample)
      })
      const activityFor = (day: string) =>
        context.db
          .select()
          .from(table)
          .where(and(eq(table.domain, image.domain!), eq(table.day, day)))

      await refreshDailyStatistics(context.db, daysAgo(0))
      await refreshDailyStatistics(context.db)
      expect(await activityFor(missedDay)).toMatchObject([
        { imagesAdded: 1, snapshotAt: null }
      ])

      const earlierDay = daysAgo(5)
      await refreshDailyStatistics(context.db, earlierDay)
      expect(await activityFor(earlierDay)).toMatchObject([
        { imagesAdded: 0, snapshotAt: null }
      ])
      await expect(
        refreshDailyStatistics(context.db, 'invalid')
      ).rejects.toThrow('valid date')
    } finally {
      await context.close()
    }
  })
})
