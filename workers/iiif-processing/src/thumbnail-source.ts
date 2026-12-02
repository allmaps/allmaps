import jpeg from 'jpeg-js'
import png from 'upng-js'
import { Image } from '@allmaps/iiif-parser'
import { ResponseError } from '@allmaps/api-shared'
import { fetchIiifResource } from '@allmaps/api-shared/db'

const maxSourcePixels = 16_000_000
// Bound the decoded RGBA canvas and PNG encoder working memory.
const maxCanvasPixels = 2 * 1024 * 1024
const maxTileCount = 64
const maxSourceBytes = 20 * 1024 * 1024

export async function thumbnailSource(info: Image) {
  const signal = AbortSignal.timeout(30_000)
  const fetchSource = (url: string) => fetchIiifResource(url, undefined, signal)
  const edge = Math.min(1024, Math.max(info.width, info.height))
  if (info.supportsAnyRegionAndSize) {
    const request = info.getImageRequest(
      { width: edge, height: edge },
      'contain'
    )
    if (!Array.isArray(request))
      return boundedBlob(await fetchSource(info.getImageUrl(request)))
  }

  // Level 0 publishers may advertise a fixed set of sizes. Prefer the closest
  // one on a proportional scale so portrait and landscape images behave alike.
  const advertised = info.sizes
    ?.filter(
      ({ width, height }) =>
        width * height <= maxSourcePixels &&
        width <= (info.maxWidth ?? Infinity) &&
        height <= (info.maxHeight ?? Infinity) &&
        width * height <= (info.maxArea ?? Infinity)
    )
    .sort(
      (a, b) =>
        Math.abs(Math.log(Math.max(a.width, a.height) / edge)) -
        Math.abs(Math.log(Math.max(b.width, b.height) / edge))
    )[0]
  if (advertised)
    return boundedBlob(
      await fetchSource(info.getImageUrl({ size: advertised }))
    )

  return stitchTiles(info, edge, signal)
}

async function stitchTiles(info: Image, edge: number, signal: AbortSignal) {
  const targetScale = Math.max(info.width, info.height) / edge
  const level = info.tileZoomLevels
    .filter(({ columns, rows, scaleFactor }) => {
      const width = Math.ceil(info.width / scaleFactor)
      const height = Math.ceil(info.height / scaleFactor)
      return columns * rows <= maxTileCount && width * height <= maxCanvasPixels
    })
    .sort(
      (a, b) =>
        Math.abs(a.scaleFactor - targetScale) -
        Math.abs(b.scaleFactor - targetScale)
    )[0]
  if (!level)
    throw new ResponseError(
      'IIIF service has no bounded thumbnail representation',
      422
    )
  const width = Math.ceil(info.width / level.scaleFactor)
  const height = Math.ceil(info.height / level.scaleFactor)
  let remainingBytes = maxSourceBytes
  const pixels = new Uint8Array(width * height * 4)
  for (let row = 0; row < level.rows; row++) {
    for (let column = 0; column < level.columns; column++) {
      const tile = info.getTileImageRequest(level, column, row)
      const url = info.getImageUrl(tile, { preferredFormats: ['jpg'] })
      const blob = await boundedBlob(
        await fetchIiifResource(url, undefined, signal),
        remainingBytes
      )
      remainingBytes -= blob.size
      const decoded = jpeg.decode(new Uint8Array(await blob.arrayBuffer()), {
        useTArray: true,
        maxResolutionInMP: maxCanvasPixels / 1_000_000,
        maxMemoryUsageInMB: 40
      })
      if (
        decoded.width !== tile.size?.width ||
        decoded.height !== tile.size.height
      )
        throw new ResponseError(
          'IIIF tile dimensions differ from its request',
          422
        )
      const left = column * level.width
      const top = row * level.height
      const stride = decoded.width * 4
      for (let y = 0; y < decoded.height; y++) {
        const scanline = decoded.data.subarray(y * stride, (y + 1) * stride)
        pixels.set(scanline, ((top + y) * width + left) * 4)
      }
    }
  }
  return new Blob([png.encode([pixels.buffer], width, height, 0)], {
    type: 'image/png'
  })
}

async function boundedBlob(response: Response, maxBytes = maxSourceBytes) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Empty upstream image')
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > maxBytes) {
      await reader.cancel()
      throw new ResponseError('Upstream thumbnail exceeds 20 MiB', 422)
    }
    chunks.push(new Uint8Array(value))
  }
  return new Blob(chunks)
}
