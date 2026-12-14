import { imageSize } from 'image-size'
import type { Image } from '@allmaps/iiif-parser'
import type { SizeObject } from '@allmaps/types'
import { ResponseError } from './shared/errors.js'
import {
  describeIiifResponse,
  fetchIiifResource,
  PublisherHtmlError,
  type PublisherFetch,
  looksLikeHtml
} from './queries/iiif.js'

export type ThumbnailInput =
  | ArrayBuffer
  | {
      data: Uint8ClampedArray<ArrayBuffer>
      width: number
      height: number
    }

export type JpegDecoder = (bytes: ArrayBuffer) => Promise<{
  width: number
  height: number
  data: Uint8Array | Uint8ClampedArray
}>

const jpegFormat = { preferredFormats: ['jpg'] }
const maxEdge = 2500
const maxSourcePixels = 3_000_000
const maxTileCount = 64
const maxSourceBytes = 20 * 1024 * 1024

export async function thumbnailSource(
  info: Image,
  decodeJpeg: JpegDecoder,
  publisherFetch?: PublisherFetch
) {
  const signal = AbortSignal.timeout(30_000)
  const edge = Math.min(1024, Math.max(info.width, info.height))
  const {
    width,
    height,
    maxWidth = Infinity,
    maxHeight = Infinity,
    maxArea = Infinity
  } = info

  if (info.supportsAnyRegionAndSize) {
    const scale = Math.min(
      Math.min(edge, maxArea) / Math.max(width, height),
      maxWidth / width,
      maxHeight / height,
      Math.sqrt(maxArea / (width * height))
    )
    const size = {
      width: Math.max(1, Math.floor(width * scale)),
      height: Math.max(1, Math.floor(height * scale))
    }
    return fetchImage(
      info.getImageUrl({ size }, jpegFormat),
      signal,
      publisherFetch
    )
  }

  // Fixed-size services can serve their listed sizes and the full image.
  const allowed = (size: SizeObject) =>
    bounded(size) &&
    size.width <= maxWidth &&
    size.height <= maxHeight &&
    size.width * size.height <= maxArea
  const distance = (size: SizeObject) =>
    Math.abs(Math.log(Math.max(size.width, size.height) / edge))
  const closest = info.sizes
    ?.filter(allowed)
    .sort((a, b) => distance(a) - distance(b))[0]
  if (closest)
    return fetchImage(
      info.getImageUrl({ size: closest }, jpegFormat),
      signal,
      publisherFetch
    )
  if (allowed(info))
    return fetchImage(info.getImageUrl({}, jpegFormat), signal, publisherFetch)

  return stitchTiles(info, edge, signal, decodeJpeg, publisherFetch)
}

function bounded({ width, height }: SizeObject) {
  return Math.max(width, height) <= maxEdge && width * height <= maxSourcePixels
}

async function stitchTiles(
  info: Image,
  edge: number,
  signal: AbortSignal,
  decodeJpeg: JpegDecoder,
  publisherFetch?: PublisherFetch
) {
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
      const { input, source } = await fetchImage(
        url,
        signal,
        publisherFetch,
        remainingBytes
      )
      remainingBytes -= input.byteLength
      let decoded
      try {
        decoded = await decodeJpeg(input)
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
  publisherFetch?: PublisherFetch,
  maxBytes = maxSourceBytes
) {
  const response = await fetchIiifResource(
    url,
    undefined,
    signal,
    publisherFetch
  )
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
  const prefix = await blob.slice(0, 512).text()
  if (
    looksLikeHtml(prefix) ||
    (response.headers.get('content-type')?.includes('text/html') &&
      prefix.trimStart().startsWith('<'))
  ) {
    throw new PublisherHtmlError(
      'Expected an image, received HTML: ' + source,
      await blob.slice(0, 8192).text()
    )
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
