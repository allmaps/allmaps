import { mercatorY } from './heat-points.ts'

export const outlineMaxZoom = 14

// Keep the existing source-layer names for styling and older consumers.
const tileBands = [
  {
    id: 'global',
    layer: 'masks_global',
    minArea: 10_000_000_000_000,
    maxArea: Infinity
  },
  {
    id: 'continent',
    layer: 'masks_continent',
    minArea: 1_000_000_000_000,
    maxArea: 10_000_000_000_000
  },
  {
    id: 'country',
    layer: 'masks_country',
    minArea: 10_000_000_000,
    maxArea: 1_000_000_000_000
  },
  {
    id: 'region',
    layer: 'masks_region',
    minArea: 100_000_000,
    maxArea: 10_000_000_000
  },
  {
    id: 'city',
    layer: 'masks_city',
    minArea: 1_000_000,
    maxArea: 100_000_000
  },
  {
    id: 'local',
    layer: 'masks_local',
    minArea: 0,
    maxArea: 1_000_000
  }
] as const

export function getTileBand(area: number | undefined) {
  return (
    tileBands.find(
      (band) =>
        area !== undefined && area >= band.minArea && area < band.maxArea
    ) ?? tileBands[tileBands.length - 1]
  )
}

export function outlineZoomRange(
  width: number,
  height: number,
  lastTileZoom = outlineMaxZoom
) {
  // Projected dimensions are in pixels at z0. Include the whole zoom level
  // on either side of the useful range so the client can crossfade.
  const span = Math.max(width, height)
  if (!(span > 0)) return { minzoom: lastTileZoom, maxzoom: lastTileZoom }
  const clamp = (zoom: number) => Math.min(lastTileZoom, Math.max(0, zoom))
  return {
    minzoom: clamp(Math.floor(Math.log2(16 / span))),
    maxzoom: clamp(Math.ceil(Math.log2(1024 / span)))
  }
}

export function footprintBounds(ring: number[][]) {
  let west = Infinity
  let east = -Infinity
  let south = Infinity
  let north = -Infinity
  for (const [longitude, latitude] of ring) {
    west = Math.min(west, longitude)
    east = Math.max(east, longitude)
    south = Math.min(south, latitude)
    north = Math.max(north, latitude)
  }

  // Preserve an unwrapped extent for viewport scoring across the antimeridian.
  const width = Math.min(360, east - west)
  west = width === 360 ? -180 : ((((west + 180) % 360) + 360) % 360) - 180
  east = west + width
  south = Math.max(-85.051129, south)
  north = Math.min(85.051129, north)
  return {
    west,
    east,
    south,
    north,
    width: (width * 512) / 360,
    height: (mercatorY(south) - mercatorY(north)) * 512
  }
}
