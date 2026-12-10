import { getCompleteGcps } from '@allmaps/api-shared'
import {
  getProjectionByDbId,
  getProjectionsByDbId
} from '@allmaps/api-shared/projections'
import type { DbMap3 } from '@allmaps/db'
import { ProjectedGcpTransformer } from '@allmaps/project'
import { polygonToGeojsonPolygon } from '@allmaps/stdlib'
import { sql } from 'drizzle-orm'
import type { Polygon } from 'geojson'
import { isGcpsValid, isResourceMaskValid } from './validate.ts'

const projections = getProjectionsByDbId()

export function computeGeoMask(map: DbMap3): Polygon | null {
  if (!isGcpsValid(map) || !isResourceMaskValid(map)) return null
  // JSONB can reorder the GCP dictionary. Fit in the same order on save and replay.
  const gcps = getCompleteGcps(map).sort((a, b) =>
    a.id.localeCompare(b.id, 'en')
  )
  const transformer = new ProjectedGcpTransformer(gcps, map.transformation, {
    internalProjection: map.resourceCrs
      ? getProjectionByDbId(projections, map.resourceCrs.id)
      : { definition: 'EPSG:3857' },
    projection: { definition: 'EPSG:4326' }
  })
  // Match the renderer's adaptive sampling along curved mask edges.
  return polygonToGeojsonPolygon(
    transformer.transformToGeo([map.resourceMask], {
      minOffsetRatio: 0.01,
      maxDepth: 5
    })
  )
}

export function geoMaskGeometry(geoMask: Polygon) {
  return sql`ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(geoMask)}), 4326)`
}
