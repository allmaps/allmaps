import { eq, inArray, sql, type SQL } from 'drizzle-orm'
import { organizations, members } from '@allmaps/db/schema/auth'
import type { Db } from '@allmaps/db'
import { isOrganizationPlan } from '../shared/tiers.js'
import { ResponseError } from '../shared/errors.js'
import { validateStatisticsRange } from './daily-domain-statistics.js'

export function queryStatisticsScopes(db: Db, memberId?: string) {
  return db
    .select({ id: organizations.id, name: organizations.name })
    .from(organizations)
    .where(
      memberId === undefined
        ? undefined
        : inArray(
            organizations.id,
            db
              .select({ id: members.organizationId })
              .from(members)
              .where(eq(members.userId, memberId))
          )
    )
    .orderBy(sql`lower(${organizations.name})`, organizations.id)
}

// The Postgres and PGlite adapters return different result envelopes.
async function statisticsRows(db: Db, query: SQL) {
  const result = await db.execute(query)
  return ('rows' in result ? result.rows : result) as Record<string, unknown>[]
}

// Every refresh includes the empty domain. Use the (domain, day) primary key
// to find the latest measurement, skipping days with only backfilled activity.
const latestSnapshot = sql`
  SELECT day, snapshot_at FROM statistics_daily
  WHERE domain = '' AND snapshot_at IS NOT NULL
  ORDER BY day DESC LIMIT 1
`

function requireSnapshot(value: unknown) {
  if (value == null)
    throw new ResponseError('Daily statistics have not been generated yet', 503)
  return timestamp(value)
}

function domainScope(organizationId?: string) {
  return organizationId === undefined
    ? sql`true`
    : sql`domain IN (
    SELECT url FROM organization_urls WHERE organization_id = ${organizationId} AND type = 'domain'
  )`
}

const numeric = (value: unknown) => Number(value ?? 0)
const timestamp = (value: unknown) =>
  (value instanceof Date ? value : new Date(String(value))).toISOString()

function snapshotCounts(row: Record<string, unknown>) {
  const images = numeric(row.images)
  const georeferencedImages = numeric(row.georeferenced_images)
  return {
    images,
    maps: numeric(row.maps),
    manifests: numeric(row.manifests),
    imagesWithoutManifest: numeric(row.images_without_manifest),
    georeferencedImages,
    ungeoreferencedImages: images - georeferencedImages,
    georeferencedPercentage: images
      ? (100 * georeferencedImages) / images
      : null
  }
}

// A backfilled period with no measurement is different from a measured zero.
const noSnapshot = {
  images: null,
  maps: null,
  manifests: null,
  imagesWithoutManifest: null,
  georeferencedImages: null,
  ungeoreferencedImages: null,
  georeferencedPercentage: null
}

export async function queryStatistics(db: Db, organizationId?: string) {
  const [row] = await statisticsRows(
    db,
    sql`
      WITH latest AS (${latestSnapshot})
      SELECT (SELECT min(day)::text FROM statistics_daily) AS first_day,
        (SELECT snapshot_at FROM latest) AS measured_at,
        sum(images) AS images, sum(maps) AS maps, sum(manifests) AS manifests,
        sum(images_without_manifest) AS images_without_manifest,
        sum(georeferenced_images) AS georeferenced_images
      FROM statistics_daily
      WHERE day = (SELECT day FROM latest) AND snapshot_at IS NOT NULL
        AND ${domainScope(organizationId)}
    `
  )
  return {
    ...snapshotCounts(row),
    measuredAt: requireSnapshot(row.measured_at),
    firstDay: String(row.first_day),
    source: 'daily' as const
  }
}

export type StatisticsInterval = 'day' | 'week' | 'month' | 'year'

export async function queryStatisticsHistory(
  db: Db,
  options: {
    from: string
    through: string
    interval: StatisticsInterval
    organizationId?: string
  }
) {
  try {
    validateStatisticsRange(options.from, options.through)
  } catch (error) {
    throw new ResponseError((error as Error).message, 400)
  }
  if (!['day', 'week', 'month', 'year'].includes(options.interval))
    throw new ResponseError('Invalid statistics interval', 400)
  // Sum activity across the period but take all totals from a single day.
  const rows = await statisticsRows(
    db,
    sql`
      WITH daily AS (
        SELECT day, date_trunc(${options.interval}, day::timestamp)::date AS period,
          sum(images_added) AS images_added, sum(maps_added) AS maps_added,
          sum(manifests_added) AS manifests_added, sum(images_first_georeferenced) AS images_first_georeferenced,
          sum(images) AS images, sum(maps) AS maps, sum(manifests) AS manifests,
          sum(images_without_manifest) AS images_without_manifest, sum(georeferenced_images) AS georeferenced_images,
          max(snapshot_at) AS snapshot_at
        FROM statistics_daily WHERE day >= ${options.from}::date AND day <= ${options.through}::date
          AND ${domainScope(options.organizationId)} GROUP BY day
      ), periods AS (
        SELECT period, count(*) AS available_days,
          sum(images_added) AS images_added, sum(maps_added) AS maps_added,
          sum(manifests_added) AS manifests_added,
          sum(images_first_georeferenced) AS images_first_georeferenced,
          max(day) FILTER (WHERE snapshot_at IS NOT NULL) AS stock_day
        FROM daily GROUP BY period
      )
      SELECT p.period::text, p.available_days, p.images_added, p.maps_added,
        p.manifests_added, p.images_first_georeferenced, p.stock_day::text,
        d.images, d.maps, d.manifests, d.images_without_manifest,
        d.georeferenced_images, d.snapshot_at AS measured_at
      FROM periods p LEFT JOIN daily d ON d.day = p.stock_day
      ORDER BY p.period
    `
  )
  return {
    from: options.from,
    through: options.through,
    interval: options.interval,
    activityBasis: 'earliest-retained-records' as const,
    periods: rows.map((row) => ({
      period: String(row.period),
      imagesAdded: numeric(row.images_added),
      mapsAdded: numeric(row.maps_added),
      manifestsAdded: numeric(row.manifests_added),
      imagesFirstGeoreferenced: numeric(row.images_first_georeferenced),
      ...(row.stock_day == null ? noSnapshot : snapshotCounts(row)),
      stockDay: row.stock_day == null ? null : String(row.stock_day),
      measuredAt: row.measured_at == null ? null : timestamp(row.measured_at),
      availableDays: numeric(row.available_days)
    }))
  }
}

// Each domain belongs to at most one organization (organization_urls.url is unique).
// Include unassigned domains so these disjoint groups reconcile to global totals.
export async function queryStatisticsOrganizations(db: Db) {
  const rows = await statisticsRows(
    db,
    sql`
      WITH latest AS (${latestSnapshot})
      SELECT o.id, o.name, o.plan, sum(s.images) AS images, sum(s.maps) AS maps,
        sum(s.georeferenced_images) AS georeferenced_images,
        (SELECT snapshot_at FROM latest) AS measured_at
      FROM statistics_daily s
      LEFT JOIN organization_urls u ON u.url = s.domain AND u.type = 'domain'
      LEFT JOIN organizations o ON o.id = u.organization_id
      WHERE s.day = (SELECT day FROM latest) AND s.snapshot_at IS NOT NULL
      GROUP BY o.id, o.name, o.plan
      ORDER BY sum(s.images) DESC, o.id
    `
  )
  return {
    measuredAt: requireSnapshot(rows[0]?.measured_at),
    organizations: rows.map((row) => ({
      id: row.id == null ? null : String(row.id),
      name: row.name == null ? 'Without organization' : String(row.name),
      plan:
        typeof row.plan === 'string' && isOrganizationPlan(row.plan)
          ? row.plan
          : null,
      images: numeric(row.images),
      maps: numeric(row.maps),
      georeferencedImages: numeric(row.georeferenced_images)
    }))
  }
}

export async function queryStatisticsDomains(db: Db) {
  const rows = await statisticsRows(
    db,
    sql`
      WITH latest AS (${latestSnapshot})
      SELECT s.domain, s.images, s.maps, s.georeferenced_images, s.manifests,
        o.id, o.name, latest.snapshot_at AS measured_at
      FROM latest
      LEFT JOIN statistics_daily s ON s.day = latest.day AND s.snapshot_at IS NOT NULL
        AND s.domain <> '' AND (s.images > 0 OR s.manifests > 0)
      LEFT JOIN organization_urls u ON u.url = s.domain AND u.type = 'domain'
      LEFT JOIN organizations o ON o.id = u.organization_id
      ORDER BY s.domain
    `
  )
  return {
    measuredAt: requireSnapshot(rows[0]?.measured_at),
    domains: rows
      .filter((row) => row.domain != null)
      .map((row) => {
        const { images, maps, manifests, georeferencedPercentage } =
          snapshotCounts(row)
        return {
          domain: String(row.domain),
          organization:
            row.id == null
              ? null
              : { id: String(row.id), name: String(row.name) },
          images,
          maps,
          manifests,
          georeferencedPercentage
        }
      })
  }
}
