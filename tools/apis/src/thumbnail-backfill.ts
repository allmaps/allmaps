import sharp from 'sharp'
import {
  thumbnailQuality,
  thumbnailSizes,
  type ThumbnailBucket,
  type ThumbnailEncoder
} from '@allmaps/api-shared/thumbnails'

export const encodeThumbnails: ThumbnailEncoder = async (input) => {
  const image =
    input instanceof ArrayBuffer
      ? sharp(Buffer.from(input))
      : sharp(input.data, {
          raw: { width: input.width, height: input.height, channels: 4 }
        })
  const thumbnails = []
  for (const size of thumbnailSizes) {
    const bytes = await image
      .clone()
      .resize({
        width: size,
        height: size,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({ quality: thumbnailQuality })
      .toBuffer()
    thumbnails.push({ size, bytes: new Uint8Array(bytes) })
  }
  return thumbnails
}

export class ThumbnailUploadError extends Error {}

export function productionThumbnailBucket(
  environment: Record<string, string | undefined>
): ThumbnailBucket {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } =
    environment
  if (!account || !token)
    throw new Error(
      'Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN with write access to allmaps-thumbnails'
    )
  const url = `https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/allmaps-thumbnails/objects/`
  return {
    async put(key, bytes, { httpMetadata }) {
      const response = await fetch(url + key, {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': httpMetadata.contentType,
          'Cache-Control': httpMetadata.cacheControl
        },
        body: bytes,
        signal: AbortSignal.timeout(30_000)
      })
      if (!response.ok)
        throw new ThumbnailUploadError(
          `Could not upload ${key} to R2 (HTTP ${response.status})`
        )
    }
  }
}
