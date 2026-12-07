import jpeg from 'jpeg-js'
import { imageSize } from 'image-size'
import { Image } from '@allmaps/iiif-parser'
import { ResponseError } from './shared/errors.js'
import {
  describeIiifResponse,
  fetchIiifResource,
  looksLikeHtml
} from './queries/iiif.js'

export type ThumbnailInput =
  | ArrayBuffer
  | {
      data: Uint8ClampedArray<ArrayBuffer>
      width: number
      height: number
    }

const jpegFormat = { preferredFormats: ['jpg'] }
const maxEdge = 2000
const maxSourcePixels = 2 * 1024 * 1024
const maxTileCount = 64
const maxSourceBytes = 20 * 1024 * 1024

export async function thumbnailSource(info: Image) {
  const signal = AbortSignal.timeout(30_000)
  const edge = Math.min(1024, Math.max(info.width, info.height))
  if (info.supportsAnyRegionAndSize) {
    const request = info.getImageRequest(
      { width: edge, height: edge },
      'contain'
    )
    if (!Array.isArray(request) && request.size && bounded(request.size))
      return fetchImage(info.getImageUrl(request, jpegFormat), signal)
  }

  // Level 0 publishers may advertise a fixed set of sizes. Prefer the closest
  // one on a proportional scale so portrait and landscape images behave alike.
  const advertised = info.sizes
    ?.filter(
      ({ width, height }) =>
        bounded({ width, height }) &&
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
    return fetchImage(
      info.getImageUrl({ size: advertised }, jpegFormat),
      signal
    )

  if (
    bounded(info) &&
    info.width <= (info.maxWidth ?? Infinity) &&
    info.height <= (info.maxHeight ?? Infinity) &&
    info.width * info.height <= (info.maxArea ?? Infinity)
  )
    return fetchImage(info.getImageUrl({}, jpegFormat), signal)

  return stitchTiles(info, edge, signal)
}

function bounded({ width, height }: { width: number; height: number }) {
  return Math.max(width, height) <= maxEdge && width * height <= maxSourcePixels
}

async function stitchTiles(info: Image, edge: number, signal: AbortSignal) {
  const targetScale = Math.max(info.width, info.height) / edge
  const level = info.tileZoomLevels
    .filter(({ columns, rows, scaleFactor }) => {
      const width = Math.ceil(info.width / scaleFactor)
      const height = Math.ceil(info.height / scaleFactor)
      return columns * rows <= maxTileCount && bounded({ width, height })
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
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let row = 0; row < level.rows; row++) {
    for (let column = 0; column < level.columns; column++) {
      const tile = info.getTileImageRequest(level, column, row)
      const url = info.getImageUrl(tile, jpegFormat)
      const { input, source } = await fetchImage(url, signal, remainingBytes)
      remainingBytes -= input.byteLength
      const tileBytes = new Uint8Array(input)
      let decoded
      try {
        decoded = jpeg.decode(tileBytes, {
          useTArray: true,
          maxResolutionInMP: maxSourcePixels / 1_000_000,
          maxMemoryUsageInMB: 40
        })
      } catch (cause) {
        throw new Error('Could not decode IIIF tile: ' + source, { cause })
      }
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
  return {
    input: { data: pixels, width, height },
    source: 'assembled IIIF tiles'
  }
}

async function fetchImage(
  url: string,
  signal: AbortSignal,
  maxBytes = maxSourceBytes
) {
  const response = await fetchIiifResource(url, undefined, signal)
  const source = describeIiifResponse(url, response)
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Empty upstream image: ' + source)
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > maxBytes) {
      await reader.cancel()
      throw new ResponseError(
        'Upstream thumbnail exceeds 20 MiB: ' + source,
        422
      )
    }
    chunks.push(new Uint8Array(value))
  }
  const blob = new Blob(chunks)
  if (looksLikeHtml(await blob.slice(0, 512).text())) {
    throw new Error('Expected an image, received HTML: ' + source)
  }
  const input = await blob.arrayBuffer()
  let dimensions
  try {
    dimensions = imageSize(new Uint8Array(input))
  } catch {
    throw new ResponseError('Invalid IIIF JPEG: ' + source, 422)
  }
  if (dimensions.type !== 'jpg' || !bounded(dimensions))
    throw new ResponseError('Expected a bounded IIIF JPEG: ' + source, 422)
  return { input, source }
}
