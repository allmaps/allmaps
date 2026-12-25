import { tileIdToZxy } from 'pmtiles'
import { mercatorY } from './heat-points.ts'

type Vertex = [number, number]
export const indexExtent = 65536
const tolerance = (0.2 * indexExtent) / 512

// Douglas–Peucker between extrema preserves the bounds used to rank sheets.
function simplify(points: Vertex[]) {
  const keep = new Set([0, points.length - 1])
  for (const axis of [0, 1])
    for (const direction of [-1, 1]) {
      let best = 0
      for (let i = 1; i < points.length; i++) {
        if (direction * points[i][axis] > direction * points[best][axis])
          best = i
      }
      keep.add(best)
    }
  const ends = [...keep].sort((a, b) => a - b)
  const stack = ends.slice(1).map((end, i) => [ends[i], end])
  while (stack.length) {
    const [from, to] = stack.pop()!
    const [x, y] = points[from]
    const dx = points[to][0] - x,
      dy = points[to][1] - y
    const length = dx * dx + dy * dy || 1
    let farthest = tolerance ** 2,
      split = 0
    for (let i = from + 1; i < to; i++) {
      const u = points[i][0] - x,
        v = points[i][1] - y
      const t = Math.min(1, Math.max(0, (u * dx + v * dy) / length))
      const distance = (u - t * dx) ** 2 + (v - t * dy) ** 2
      if (distance > farthest) {
        split = i
        farthest = distance
      }
    }
    if (split) {
      keep.add(split)
      stack.push([from, split], [split, to])
    }
  }
  return points.filter((_, i) => keep.has(i))
}

export function indexOutline(cell: number, ring: number[][]) {
  const [zoom, x, y] = tileIdToZxy(cell)
  const size = 2 ** zoom
  const points = ring.map(([lng, lat]): Vertex => [
    Math.round((((lng + 180) / 360) * size - x) * indexExtent),
    Math.round(
      (mercatorY(Math.max(-85.05112878, Math.min(85.05112878, lat))) * size -
        y) *
        indexExtent
    )
  ])
  const line = simplify(points)
  // Very distorted masks may overflow signed MVT deltas or collapse to a point.
  if (
    line.length < 4 ||
    line.some(([u, v]) => Math.abs(u) > 1e9 || Math.abs(v) > 1e9)
  )
    return {
      line: [
        [0, 0],
        [1, 1]
      ] as Vertex[],
      fallback: JSON.stringify(ring)
    }
  return { line }
}
