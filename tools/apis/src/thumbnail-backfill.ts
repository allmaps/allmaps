import { AwsClient } from 'aws4fetch'
import sharp from 'sharp'
import {
  thumbnailQuality,
  thumbnailSizes,
  type ThumbnailBucket,
  type ThumbnailEncoder
} from '@allmaps/api-shared/thumbnails'

export async function decodeJpeg(bytes: ArrayBuffer) {
  const { data, info } = await sharp(Buffer.from(bytes))
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

export const encodeThumbnails: ThumbnailEncoder = async (input) => {
  const image =
    input instanceof ArrayBuffer
      ? sharp(Buffer.from(input))
      : sharp(input.data, {
          raw: { width: input.width, height: input.height, channels: 4 }
        })
  const thumbnails = []
  for (const size of thumbnailSizes) {
    const { data, info } = await image
      .clone()
      .resize({
        width: size,
        height: size,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({ quality: thumbnailQuality })
      .toBuffer({ resolveWithObject: true })
    thumbnails.push({
      size,
      width: info.width,
      height: info.height,
      bytes: new Uint8Array(data)
    })
  }
  return thumbnails
}

export class ThumbnailUploadError extends Error {}

export function productionThumbnailBucket(
  environment: Record<string, string | undefined>
): ThumbnailBucket {
  const {
    CLOUDFLARE_ACCOUNT_ID: account,
    R2_ACCESS_KEY_ID: accessKeyId,
    R2_SECRET_ACCESS_KEY: secretAccessKey
  } = environment
  if (!account || !accessKeyId || !secretAccessKey)
    throw new Error(
      'Set CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY for allmaps-thumbnails'
    )
  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: 's3',
    region: 'auto',
    retries: 0
  })
  const bucket = `https://${account}.r2.cloudflarestorage.com/allmaps-thumbnails`
  return {
    async put(key, bytes, { httpMetadata }) {
      const response = await client
        .fetch(`${bucket}/${key}`, {
          method: 'PUT',
          headers: {
            'Content-Type': httpMetadata.contentType,
            'Cache-Control': httpMetadata.cacheControl
          },
          body: bytes,
          signal: AbortSignal.timeout(30_000)
        })
        .catch((cause) => {
          throw new ThumbnailUploadError(`Could not upload ${key} to R2`, {
            cause
          })
        })
      if (!response.ok)
        throw new ThumbnailUploadError(
          `Could not upload ${key} to R2 (HTTP ${response.status})`
        )
    }
  }
}
