import decode, { init as initJpeg } from '@jsquash/jpeg/decode.js'
import resize, { initResize } from '@jsquash/resize'
import encode, { init as initWebp } from '@jsquash/webp/encode.js'
import jpegModule from '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm'
import resizeModule from '@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm'
import webpModule from '@jsquash/webp/codec/enc/webp_enc_simd.wasm'
import {
  thumbnailQuality,
  thumbnailSizes,
  type ThumbnailEncoder
} from '@allmaps/api-shared/thumbnails'

let jpegReady: Promise<void> | undefined
export async function decodeJpeg(bytes: ArrayBuffer) {
  await (jpegReady ??= initJpeg(jpegModule))
  return decode(bytes)
}

let codecs: Promise<unknown> | undefined

export const encodeThumbnails: ThumbnailEncoder = async (input) => {
  await (codecs ??= Promise.all([
    initResize(resizeModule),
    initWebp(webpModule)
  ]))
  const image =
    input instanceof ArrayBuffer
      ? await decodeJpeg(input)
      : { ...input, colorSpace: 'srgb' as const }
  const thumbnails = []
  for (const size of thumbnailSizes) {
    const scale = Math.min(1, size / Math.max(image.width, image.height))
    const resized =
      scale === 1
        ? image
        : await resize(image, {
            width: Math.max(1, Math.round(image.width * scale)),
            height: Math.max(1, Math.round(image.height * scale)),
            method: 'lanczos3',
            premultiply: false,
            linearRGB: false
          })
    const bytes = await encode(resized, { quality: thumbnailQuality })
    thumbnails.push({
      size,
      width: resized.width,
      height: resized.height,
      bytes: new Uint8Array(bytes)
    })
  }
  return thumbnails
}
