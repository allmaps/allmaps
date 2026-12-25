import { gzipSync, gunzipSync } from 'node:zlib'
import { VectorTile } from '@mapbox/vector-tile'
import { fromVectorTileJs } from '@maplibre/vt-pbf'
import { PbfReader } from 'pbf'

import { copyTileMetadata } from './tile-metadata.ts'
import { heatYearProperties } from './heat-points.ts'

type Cell = {
  x: number
  y: number
  width: number
  height: number
  weight: number
  shapeZoom?: number
  heatShape?: string
  heatGrid?: number
  metadata: ReturnType<typeof copyTileMetadata>
  years: Map<number, number>
}

// Ordinary tiles pass through untouched. Only an oversized tile needs a
// coarser grid. Keep separate decades, undated sheets and point-to-mask fades.
export function fitHeatPointTile(bytes: Uint8Array, budget = 96_000) {
  if (bytes.length <= budget) return bytes
  const layer = new VectorTile(new PbfReader(gunzipSync(bytes))).layers
    .small_maps
  const points = Array.from({ length: layer.length }, (_, i) => {
    const feature = layer.feature(i)
    return {
      point: feature.loadGeometry()[0][0],
      properties: feature.properties
    }
  })
  for (
    let cellSize = layer.extent / 128;
    cellSize <= 2 * layer.extent;
    cellSize *= 2
  ) {
    const cells = new Map<string, Cell>()
    for (const { point, properties: p } of points) {
      const decade =
        p.decade ??
        (typeof p.year === 'number' ? 10 * Math.floor(p.year / 10) : undefined)
      const shapeZoom =
        typeof p.shapeZoom === 'number' ? p.shapeZoom : undefined
      const heatShape =
        typeof p.heatShape === 'string' ? p.heatShape : undefined
      const key = [
        Math.floor(point.x / cellSize),
        Math.floor(point.y / cellSize),
        decade,
        p.hasAnalysisIssues,
        p.organizationId,
        p.imageMapCount,
        p.manifestMapCount,
        heatShape,
        shapeZoom
      ].join('/')
      const cell = cells.get(key) ?? {
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        weight: 0,
        metadata: copyTileMetadata(p),
        years: new Map<number, number>(),
        heatShape,
        heatGrid: typeof p.heatGrid === 'number' ? p.heatGrid : undefined,
        shapeZoom
      }
      // Only a merge loses spatial detail. A lone input keeps its original grid.
      if (cell.weight) {
        cell.heatGrid = Math.min(
          cell.heatGrid ?? Infinity,
          Number(p.heatGrid ?? Infinity),
          Math.max(1, layer.extent / cellSize)
        )
      }
      const weight = Number(p.weight)
      cell.x += point.x * weight
      cell.y += point.y * weight
      cell.width += Number(p.width) * weight
      cell.height += Number(p.height) * weight
      cell.weight += weight
      if (typeof p.year === 'number')
        cell.years.set(p.year, (cell.years.get(p.year) ?? 0) + weight)
      else if (typeof p.decade === 'number')
        for (let offset = 0; offset < 10; offset++) {
          const count = Number(p['y' + offset] ?? 0)
          const year = p.decade + offset
          if (count) cell.years.set(year, (cell.years.get(year) ?? 0) + count)
        }
      cells.set(key, cell)
    }
    const features = Array.from(cells.values(), (cell) => {
      const { years, weight, shapeZoom } = cell
      const properties = {
        width: Number((cell.width / weight).toPrecision(2)),
        height: Number((cell.height / weight).toPrecision(2)),
        weight,
        ...(cell.heatGrid && { heatGrid: cell.heatGrid }),
        ...(cell.heatShape && { heatShape: cell.heatShape }),
        ...(shapeZoom !== undefined && { shapeZoom }),
        ...cell.metadata,
        ...heatYearProperties(years.keys().next().value, years)
      }
      const location = points[0].point.clone()
      location.x = Math.round(cell.x / weight)
      location.y = Math.round(cell.y / weight)
      return {
        type: 1 as const,
        id: undefined,
        extent: layer.extent,
        properties,
        loadGeometry: () => [[location]]
      }
    })
    const encoded = gzipSync(
      fromVectorTileJs({
        layers: {
          small_maps: {
            name: layer.name,
            version: layer.version,
            extent: layer.extent,
            length: features.length,
            feature: (i) => features[i]
          }
        }
      })
    )
    if (encoded.length <= budget) return encoded
  }
  throw new Error('Heat points exceed their tile budget after aggregation')
}
