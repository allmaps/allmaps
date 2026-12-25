import { intersection } from 'polyclip-ts'

import { mercatorY } from './heat-points.ts'

type Point = [number, number]
export type Polygon = Point[][]

export const minimumOverlap = 0.9

export function polygonArea(rings: Polygon) {
  let area = 0
  for (const [index, ring] of rings.entries()) {
    // Translating to the first vertex avoids cancellation for small footprints.
    const [originX, originY] = ring[0]
    let twiceArea = 0
    for (let i = 1; i < ring.length; i++) {
      const [x0, y0] = ring[i - 1]
      const [x1, y1] = ring[i]
      twiceArea +=
        (x0 - originX) * (y1 - originY) - (x1 - originX) * (y0 - originY)
    }
    area += ((index === 0 ? 1 : -1) * Math.abs(twiceArea)) / 2
  }
  return area
}

export function projectFootprint(coordinates: number[][][]) {
  let west = Infinity,
    east = -Infinity,
    top = Infinity,
    bottom = -Infinity
  const rings = coordinates.map((ring) =>
    ring.map(([longitude, latitude]): Point => {
      const x = 512 * (longitude / 360 + 0.5)
      const y =
        512 * mercatorY(Math.max(-85.05112878, Math.min(85.05112878, latitude)))
      west = Math.min(west, x)
      east = Math.max(east, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      return [x, y]
    })
  )
  return {
    rings,
    area: polygonArea(rings),
    west,
    east,
    top,
    bottom,
    centerX: (west + east) / 2,
    centerY: (top + bottom) / 2
  }
}

type Footprint = ReturnType<typeof projectFootprint>

function nearBoundary(
  x: number,
  y: number,
  rings: Polygon,
  toleranceSquared: number
) {
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const [startX, startY] = ring[i - 1]
      const dx = ring[i][0] - startX
      const dy = ring[i][1] - startY
      const offsetX = x - startX
      const offsetY = y - startY
      const lengthSquared = dx * dx + dy * dy
      const fraction =
        lengthSquared === 0
          ? 0
          : Math.max(
              0,
              Math.min(1, (offsetX * dx + offsetY * dy) / lengthSquared)
            )
      if (
        (offsetX - fraction * dx) ** 2 + (offsetY - fraction * dy) ** 2 <=
        toleranceSquared
      )
        return true
    }
  }
  return false
}

function boundaryWithin(
  first: Polygon,
  second: Polygon,
  toleranceSquared: number
) {
  // Sample vertices and edge midpoints against segments, including hole boundaries.
  return first.every((ring) =>
    ring.slice(1).every(([x, y], i) => {
      const [previousX, previousY] = ring[i]
      return (
        nearBoundary(x, y, second, toleranceSquared) &&
        nearBoundary(
          (x + previousX) / 2,
          (y + previousY) / 2,
          second,
          toleranceSquared
        )
      )
    })
  )
}

export function similarBoundaries(
  a: Footprint,
  b: Footprint,
  tolerance: number
) {
  return (
    Math.min(a.area, b.area) > 0 &&
    Math.min(a.area, b.area) >= minimumOverlap * Math.max(a.area, b.area) &&
    Math.abs(a.west - b.west) <= tolerance &&
    Math.abs(a.east - b.east) <= tolerance &&
    Math.abs(a.top - b.top) <= tolerance &&
    Math.abs(a.bottom - b.bottom) <= tolerance &&
    boundaryWithin(a.rings, b.rings, tolerance ** 2) &&
    boundaryWithin(b.rings, a.rings, tolerance ** 2)
  )
}

export function intersectionOverUnion(a: Footprint, b: Footprint) {
  // A clipping failure on malformed geometry must leave the outlines separate.
  try {
    const shared = intersection(a.rings, b.rings).reduce(
      (sum, polygon) => sum + polygonArea(polygon),
      0
    )
    return shared / (a.area + b.area - shared)
  } catch {
    return 0
  }
}
