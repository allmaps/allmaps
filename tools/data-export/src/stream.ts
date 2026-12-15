import postgres from 'postgres'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'

import { getPostgresDb, schema } from '@allmaps/db'
import {
  currentMapAnalysis,
  currentMapColors,
  currentThumbnailMetadata,
  mapYear
} from '@allmaps/api-shared/db'

import type { DbRow } from '@allmaps/api-shared/types'

export type RawExportRow = {
  checksum: string
  image_checksum: string
  created_at: string
  updated_at: string
  map: DbRow['map']
  geo_mask: DbRow['geoMask']
  scale: number | null
  area: number | null
  image: Omit<NonNullable<DbRow['image']>, 'thumbnails'> | null
  thumbnails: NonNullable<DbRow['image']>['thumbnails']
  analysis: DbRow['analysis']
  prominent_colors: DbRow['prominentColors']
  year: DbRow['year']
}

export type StreamMapsOptions = {
  includeImageMetadata: boolean
  batchSize: number
  databaseUrl: string
  onRow: (row: DbRow) => Promise<void>
}

export async function streamMaps({
  includeImageMetadata,
  batchSize,
  databaseUrl,
  onRow
}: StreamMapsOptions) {
  const client = postgres(databaseUrl, {
    max: 1
  })

  try {
    // Use the API's metadata expressions with the export's streaming cursor.
    const db = getPostgresDb(client)
    const metadata = includeImageMetadata
      ? sql`
          ${currentMapAnalysis(db, schema.maps)} as analysis,
          ${currentMapColors(db, schema.maps)} as prominent_colors,
          (${mapYear(db, schema.maps.imageId)}) as year,
          ${currentThumbnailMetadata(db, schema.images)} as thumbnails
        `
      : sql`null as analysis, null as prominent_colors, null as year, null as thumbnails`
    const image = sql`
        jsonb_build_object(
          'id', images.id,
          'uri', images.uri,
          'embedded', images.embedded,
          'organizationUrl', case
            when organization_urls.url is null then null
            else jsonb_build_object(
              'url', organization_urls.url,
              'organization', case
                when organizations.id is null then null
                else jsonb_build_object(
                  'id', organizations.id,
                  'name', organizations.name,
                  'homepage', organizations.homepage,
                  'slug', organizations.slug,
                  'plan', organizations.plan
                )
              end
            )
          end,
          'canvases', coalesce(canvases_agg.canvases, '[]'::jsonb)
        )
    `
    const imageJoins = sql`
      left join iiif.images on images.id = maps.image_id
      left join organization_urls
        on organization_urls.url = images.domain
        and organization_urls.type = 'domain'
      left join organizations on organizations.id = organization_urls.organization_id
      left join lateral (
        select jsonb_agg(
          jsonb_build_object(
            'id', canvases.id,
            'uri', canvases.uri,
            'label', canvases.label,
            'manifests', coalesce(manifests_agg.manifests, '[]'::jsonb)
          )
          order by canvases.id
        ) as canvases
        from iiif.canvases_images as canvases_to_images
        join iiif.canvases on canvases.id = canvases_to_images.canvas_id
        left join lateral (
          select jsonb_agg(
            jsonb_build_object(
              'id', manifests.id,
              'uri', manifests.uri,
              'label', manifests.label
            )
            order by manifests.id
          ) as manifests
          from iiif.manifests_canvases as manifests_to_canvases
          join iiif.manifests on manifests.id = manifests_to_canvases.manifest_id
          where manifests_to_canvases.canvas_id = canvases.id
        ) manifests_agg on true
        where canvases_to_images.image_id = images.id
      ) canvases_agg on true
    `
    const query = new PgDialect().sqlToQuery(sql`
      select
        maps.checksum,
        maps.image_checksum,
        maps.created_at,
        maps.updated_at,
        maps.data as map,
        ST_AsGeoJSON(maps.geo_mask)::json as geo_mask,
        maps.scale,
        maps.area,
        ${metadata},
        ${includeImageMetadata ? image : sql`null`} as image
      from maps
      ${includeImageMetadata ? imageJoins : sql``}
      where maps.latest = true
        and maps.geo_mask is not null
      order by maps.updated_at desc
    `)
    const cursor = client
      .unsafe<RawExportRow[]>(
        query.sql,
        query.params as postgres.ParameterOrJSON<never>[]
      )
      .cursor(batchSize)

    for await (const rows of cursor) {
      for (const row of rows) {
        await onRow(normalizeExportRow(row))
      }
    }
  } finally {
    await client.end()
  }
}

function normalizeExportRow(row: RawExportRow): DbRow {
  return {
    map: row.map,
    geoMask: row.geo_mask,
    image: row.image && { ...row.image, thumbnails: row.thumbnails },
    analysis: row.analysis,
    prominentColors: row.prominent_colors,
    year: row.year,
    checksum: row.checksum,
    imageChecksum: row.image_checksum,
    // Drizzle configures the shared postgres.js client to return timestamps as text.
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    scale: row.scale,
    area: row.area
  }
}
