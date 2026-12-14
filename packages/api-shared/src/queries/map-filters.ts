import { eq, inArray, sql } from 'drizzle-orm'
import { schema } from '@allmaps/db/schema'
import type { Db } from '@allmaps/db'
import type { MapsQueryParams } from '../types.js'

function mapPredicates(
  db: Db,
  maps: typeof schema.maps,
  params: Partial<MapsQueryParams>
) {
  const predicates = []
  const { intersectsWith, containedBy } = params
  if (intersectsWith?.length === 2) {
    const [lat, lng] = intersectsWith
    predicates.push(
      sql`ST_Contains(${maps.geoMask}, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326))`
    )
  } else if (intersectsWith?.length === 4) {
    const [south, west, north, east] = intersectsWith
    predicates.push(
      sql`ST_Intersects(${maps.geoMask}, ST_MakeEnvelope(${west}, ${south}, ${east}, ${north}, 4326))`
    )
  }
  if (containedBy) {
    const [south, west, north, east] = containedBy
    predicates.push(
      sql`ST_Contains(ST_MakeEnvelope(${west}, ${south}, ${east}, ${north}, 4326), ${maps.geoMask})`
    )
  }
  // With a specific canvas or manifest, keep all constraints on the same
  // link in imageFilters. Otherwise match image IDs through the link tables
  // without reading canvas rows or duplicating maps with multiple matches.
  if (params.manifestDomain && !params.canvasId && !params.manifestId) {
    const { manifests, manifestsToCanvases, canvasesToImages } = schema
    const images = db
      .select({ id: canvasesToImages.imageId })
      .from(manifestsToCanvases)
      .innerJoin(
        canvasesToImages,
        eq(canvasesToImages.canvasId, manifestsToCanvases.canvasId)
      )
      .innerJoin(manifests, eq(manifests.id, manifestsToCanvases.manifestId))
      .where(eq(manifests.domain, params.manifestDomain))
    predicates.push(inArray(maps.imageId, images))
  }
  return predicates.length ? sql.join(predicates, sql` AND `) : sql`TRUE`
}

export function mapFilters(db: Db, params: Partial<MapsQueryParams>) {
  return {
    area: { lt: params.maxArea, gt: params.minArea },
    scale: { lt: params.maxScale, gt: params.minScale },
    updatedAt: { gte: params.modifiedAfter, lte: params.modifiedBefore },
    RAW: (maps: typeof schema.maps) => mapPredicates(db, maps, params)
  }
}

export function imageFilters(params: Partial<MapsQueryParams>) {
  return {
    domain: { eq: params.imageServiceDomain },
    canvases:
      params.canvasId || params.manifestId
        ? {
            id: { eq: params.canvasId },
            manifests:
              params.manifestId || params.manifestDomain
                ? {
                    id: { eq: params.manifestId },
                    domain: { eq: params.manifestDomain }
                  }
                : undefined
          }
        : undefined
  }
}
