import decodeWebp, { init } from '@jsquash/webp/decode.js'
import webpModule from '@jsquash/webp/codec/dec/webp_dec.wasm'
import { detectProminentColors } from '@allmaps/prominent-colors'

let ready: Promise<void> | undefined

export async function thumbnailDetector(bucket: R2Bucket, imageId: string) {
  const object = await bucket.get(imageId + '/512.webp')
  if (!object)
    throw new Error('Published 512px thumbnail is missing for ' + imageId)
  await (ready ??= init(webpModule))
  const pixels = await decodeWebp(await object.arrayBuffer())
  return (map: { width: number; height: number; mask: [number, number][] }) =>
    detectProminentColors(pixels, [map.width, map.height], map.mask)
}
