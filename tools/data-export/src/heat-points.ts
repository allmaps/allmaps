import type { TileMetadata } from './tile-metadata.ts'

const heatGrid = 64

type HeatPoint = Omit<TileMetadata, 'hasThumbnail' | 'prominentColor'> & {
  id?: string
  longitude: number
  latitude: number
  width: number
  height: number
  year?: number
  weight: number
}

export function mercatorY(latitude: number) {
  return (1 - Math.asinh(Math.tan((latitude * Math.PI) / 180)) / Math.PI) / 2
}

// Take the midpoint of the widest interior interval on a horizontal slice.
// Pairing crossings across all rings also excludes holes.
export function interiorLongitude(rings: number[][][], latitude: number) {
  const crossings: number[] = []
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x0, y0] = ring[j]
      const [x1, y1] = ring[i]
      const crossesLatitude =
        (y0 <= latitude && y1 > latitude) || (y1 <= latitude && y0 > latitude)
      if (crossesLatitude) {
        crossings.push(x0 + ((latitude - y0) * (x1 - x0)) / (y1 - y0))
      }
    }
  }
  crossings.sort((a, b) => a - b)
  let width = 0
  let longitude: number | undefined
  for (let i = 1; i < crossings.length; i += 2) {
    const span = crossings[i] - crossings[i - 1]
    if (span > width) {
      width = span
      longitude = (crossings[i] + crossings[i - 1]) / 2
    }
  }
  return longitude
}

// A single year needs one tag; a mixed decade retains a count for each year.
export function heatYearProperties(
  year?: number,
  counts?: Map<number, number>
) {
  if (!counts || counts.size < 2) return year === undefined ? {} : { year }
  const years: Record<string, number> = {}
  for (const [memberYear, count] of counts) {
    years.decade = Math.floor(memberYear / 10) * 10
    years['y' + (memberYear - years.decade)] = count
  }
  return years
}

function heatFeature(
  point: HeatPoint,
  minzoom: number,
  maxzoom: number,
  shapeZoom?: number,
  rings?: number[][][],
  yearCounts?: Map<number, number>
) {
  return (
    JSON.stringify({
      type: 'Feature',
      geometry: rings
        ? { type: 'Polygon', coordinates: rings }
        : { type: 'Point', coordinates: [point.longitude, point.latitude] },
      properties: {
        id: rings || point.weight === 1 ? point.id : undefined,
        width: Number(point.width.toPrecision(2)),
        height: Number(point.height.toPrecision(2)),
        weight: rings ? undefined : point.weight,
        heatGrid: point.weight > 1 ? heatGrid : undefined,
        hasAnalysisIssues: point.hasAnalysisIssues,
        organizationId: point.organizationId,
        imageMapCount: point.imageMapCount,
        manifestMapCount: point.manifestMapCount,
        ...heatYearProperties(point.year, yearCounts),
        shapeZoom
      },
      tippecanoe: {
        layer: rings ? 'small_map_masks' : 'small_maps',
        minzoom,
        maxzoom
      }
    }) + '\n'
  )
}

export const indexMaxZoom = 10

export function maskShapeZoom(span: number) {
  return span * 2 ** indexMaxZoom >= 1
    ? Math.max(0, Math.ceil(Math.log2(18 / span)))
    : undefined
}

export function createHeatIndex(maskMaxZoom = indexMaxZoom) {
  const individualPointsZoom = 8
  const levels = Array.from(
    { length: individualPointsZoom },
    () => new Map<string, HeatPoint & { yearCounts: Map<number, number> }>()
  )
  return {
    *add(point: Omit<HeatPoint, 'weight'>, rings?: number[][][]) {
      const span = Math.max(point.width, point.height)
      // Masks below one pixel at the final tile zoom can collapse during tiling.
      const shapeZoom = rings ? maskShapeZoom(span) : undefined
      // Send both geometries only for the zoom level where they crossfade.
      const lastPointZoom = Math.min(indexMaxZoom, (shapeZoom ?? Infinity) - 1)
      const firstIndividualZoom = Math.min(individualPointsZoom, lastPointZoom)
      const x = (point.longitude + 180) / 360
      const y = mercatorY(point.latitude)
      // Group sheets of similar dimensions so the size fade still works.
      const sizeClass =
        Math.floor(2 * Math.log2(point.width)) +
        '/' +
        Math.floor(2 * Math.log2(point.height))
      for (const [zoom, cells] of levels.entries()) {
        if (zoom >= firstIndividualZoom) break
        const cellsPerWorld = heatGrid * 2 ** zoom
        const key =
          Math.floor(x * cellsPerWorld) +
          '/' +
          Math.floor(y * cellsPerWorld) +
          '/' +
          // Subpixel sheets contribute full heat at this zoom and can share a cell.
          (span * 2 ** zoom < 2 ? 'tiny' : sizeClass) +
          '/' +
          (point.year === undefined ? 'undated' : Math.floor(point.year / 10)) +
          '/' +
          point.hasAnalysisIssues +
          '/' +
          point.imageMapCount +
          '/' +
          point.manifestMapCount +
          '/' +
          (point.organizationId ?? '')
        const cell = cells.get(key)
        if (!cell) {
          const yearCounts = new Map<number, number>()
          if (point.year !== undefined) yearCounts.set(point.year, 1)
          cells.set(key, { ...point, weight: 1, yearCounts })
          continue
        }
        if (point.year !== undefined)
          cell.yearCounts.set(
            point.year,
            (cell.yearCounts.get(point.year) ?? 0) + 1
          )
        cell.weight++
        cell.longitude += (point.longitude - cell.longitude) / cell.weight
        cell.latitude += (point.latitude - cell.latitude) / cell.weight
        cell.width += (point.width - cell.width) / cell.weight
        cell.height += (point.height - cell.height) / cell.weight
      }
      const sheet = { ...point, weight: 1 }
      // Carry a center until the footprint has faded into its outline. The tile
      // merger removes it sooner wherever a mask covers the sheet.
      const lastFallbackZoom =
        shapeZoom === undefined
          ? lastPointZoom
          : Math.min(indexMaxZoom, Math.floor(Math.log2(160 / span)))
      if (lastFallbackZoom >= 0) {
        yield heatFeature(
          sheet,
          Math.max(0, firstIndividualZoom),
          lastFallbackZoom,
          shapeZoom
        )
      }
      if (shapeZoom !== undefined) {
        const firstMaskZoom = Math.min(indexMaxZoom, Math.max(0, shapeZoom - 1))
        // A 1024 px footprint already reaches the full-outline threshold on
        // an 8192 px viewport. Skip its transparent interior at higher zooms.
        const lastMaskZoom = Math.min(
          maskMaxZoom,
          Math.ceil(Math.log2(1024 / span))
        )
        if (lastMaskZoom >= firstMaskZoom)
          yield heatFeature(
            sheet,
            firstMaskZoom,
            lastMaskZoom,
            shapeZoom,
            rings
          )
      }
    },
    *aggregates() {
      for (const [zoom, cells] of levels.entries()) {
        for (const point of cells.values())
          yield heatFeature(
            point,
            zoom,
            zoom,
            undefined,
            undefined,
            point.yearCounts
          )
      }
    }
  }
}
