import type { Ring, Size } from '@allmaps/types'

type ColorBin = { count: number; red: number; green: number; blue: number }
type Pixels = { width: number; height: number; data: Uint8ClampedArray }
type ProminentColor = { rgb: [number, number, number]; share: number }

const linear = Array.from({ length: 256 }, (_, value) => {
  const x = value / 255
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
})
function labComponent(value: number) {
  return value > (6 / 29) ** 3
    ? Math.cbrt(value)
    : value / (3 * (6 / 29) ** 2) + 4 / 29
}

// Quantize D65 CIELAB into two-unit bins. Each axis fits in seven bits,
// including room on either side for the five-bin search radius.
function binKey(red: number, green: number, blue: number) {
  const r = linear[red]
  const g = linear[green]
  const b = linear[blue]
  const x = labComponent(
    (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047
  )
  const y = labComponent(0.2126729 * r + 0.7151522 * g + 0.072175 * b)
  const z = labComponent(
    (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883
  )
  return (
    Math.round((116 * y - 16) / 2) * 128 * 128 +
    (Math.round(250 * (x - y)) + 64) * 128 +
    Math.round(100 * (y - z)) +
    64
  )
}

const radius = 5
const rowWidth = 128
// L* ranges from 0 to 100, quantized in steps of two. Pad both ends so the
// five-bin neighborhood of black or white can include empty lightness rows.
const lightnessLevels = 51
const rowPadding = radius * rowWidth

const neighbors: number[] = []
const rowDeltas: number[] = []
const halfWidths: number[] = []
for (let l = -radius; l <= radius; l++) {
  for (let a = -radius; a <= radius; a++) {
    const remaining = radius * radius - l * l - a * a
    if (remaining < 0) continue
    const halfWidth = Math.floor(Math.sqrt(remaining))
    const rowDelta = l * rowWidth + a
    rowDeltas.push(rowDelta)
    halfWidths.push(halfWidth)
    for (let b = -halfWidth; b <= halfWidth; b++)
      neighbors.push(rowDelta * rowWidth + b)
  }
}

function takeLargestGroup(
  bins: Map<number, ColorBin>,
  total: number
): ProminentColor {
  // A row fixes L* and a*. Store cumulative counts along b* only for occupied
  // rows. All missing rows point to the same zero-filled first row.
  const rowOffsets = new Int32Array((lightnessLevels + 2 * radius) * rowWidth)
  let length = rowWidth
  for (const key of bins.keys()) {
    const row = (key >>> 7) + rowPadding
    if (rowOffsets[row] === 0) {
      rowOffsets[row] = length
      length += rowWidth
    }
  }
  const prefix = new Float64Array(length)
  for (const [key, bin] of bins) {
    const row = (key >>> 7) + rowPadding
    prefix[rowOffsets[row] + (key & 127)] = bin.count
  }
  for (let offset = rowWidth; offset < length; offset += rowWidth) {
    let count = 0
    for (let i = offset; i < offset + rowWidth; i++) {
      count += prefix[i]
      prefix[i] = count
    }
  }

  let bestKey = Infinity
  let bestCount = 0
  for (const key of bins.keys()) {
    let count = 0
    const row = (key >>> 7) + rowPadding
    const column = key & 127
    // Each slice of the sphere is an inclusive range in one row. Subtract
    // its two prefix counts to sum all 515 bins in 81 range queries.
    for (let i = 0; i < rowDeltas.length; i++) {
      const center = rowOffsets[row + rowDeltas[i]] + column
      const halfWidth = halfWidths[i]
      count += prefix[center + halfWidth] - prefix[center - halfWidth - 1]
    }
    if (count > bestCount || (count === bestCount && key < bestKey)) {
      bestKey = key
      bestCount = count
    }
  }
  let red = 0
  let green = 0
  let blue = 0
  for (const delta of neighbors) {
    const key = bestKey + delta
    const bin = bins.get(key)
    if (!bin) continue
    red += bin.red
    green += bin.green
    blue += bin.blue
    bins.delete(key)
  }
  return {
    rgb: [
      Math.round(red / bestCount),
      Math.round(green / bestCount),
      Math.round(blue / bestCount)
    ],
    share: bestCount / total
  }
}

/**
 * Group similar shades among the nontransparent pixels sampled from the thumbnail.
 * @param pixels - Decoded RGBA thumbnail.
 * @param size - Full image width and height in resource coordinates.
 * @param mask - Optional map outline in resource coordinates. Defaults to the full image.
 * @returns Up to two RGB colors ranked by share of the sampled pixels, or an empty array if no pixels qualify.
 */
export function detectProminentColors(
  pixels: Pixels,
  size: Size,
  mask: Ring = [
    [0, 0],
    [size[0], 0],
    [size[0], size[1]],
    [0, size[1]]
  ]
): ProminentColor[] {
  const ring = mask.map(([x, y]) => [
    (x * pixels.width) / size[0],
    (y * pixels.height) / size[1]
  ])
  const bins = new Map<number, ColorBin>()
  let total = 0
  for (let y = 0; y < pixels.height; y += 2) {
    const scan = y + 0.5
    const crossings: number[] = []
    for (let i = 0, prev = ring.length - 1; i < ring.length; prev = i++) {
      const [x1, y1] = ring[prev],
        [x2, y2] = ring[i]
      if (y1 > scan !== y2 > scan)
        crossings.push(x1 + ((scan - y1) * (x2 - x1)) / (y2 - y1))
    }
    crossings.sort((a, b) => a - b)
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const first = Math.max(0, Math.ceil((crossings[i] - 0.5) / 2) * 2)
      const end = Math.min(pixels.width, crossings[i + 1] - 0.5)
      for (let x = first; x < end; x += 2) {
        const offset = (y * pixels.width + x) * 4
        if (!pixels.data[offset + 3]) continue
        const red = pixels.data[offset],
          green = pixels.data[offset + 1],
          blue = pixels.data[offset + 2]
        const key = binKey(red, green, blue)
        let bin = bins.get(key)
        if (!bin) {
          bin = { count: 0, red: 0, green: 0, blue: 0 }
          bins.set(key, bin)
        }
        bin.count++
        bin.red += red
        bin.green += green
        bin.blue += blue
        total++
      }
    }
  }
  const colors: ProminentColor[] = []
  while (colors.length < 2 && bins.size)
    colors.push(takeLargestGroup(bins, total))
  return colors
}
