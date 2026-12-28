import timers from 'node:timers/promises'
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

// Permanent R2 errors (e.g. invalid credentials) affect the entire run.
export class ThumbnailBucketError extends Error {}

const checkpointKey = '_backfill/after.txt'
const maxRetries = 2

export function productionThumbnailBucket(
  environment: Record<string, string | undefined>
) {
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
  async function request(key: string, init: RequestInit) {
    for (let attempt = 0; ; attempt++) {
      if (attempt) await timers.setTimeout(1000 * 2 ** (attempt - 1))
      let response: Response
      try {
        response = await client.fetch(bucket + '/' + key, {
          ...init,
          signal: AbortSignal.timeout(10_000)
        })
      } catch (cause) {
        if (attempt < maxRetries) continue
        throw new Error('R2 request failed for ' + key, { cause })
      }
      if (response.ok) return response
      await response.body?.cancel()
      const status = response.status
      if (init.method === 'GET' && status === 404) return
      const message = 'R2 request failed for ' + key + ' (HTTP ' + status + ')'
      if (status !== 408 && status !== 429 && status < 500)
        throw new ThumbnailBucketError(message)
      if (attempt === maxRetries) throw new Error(message)
    }
  }

  const put: ThumbnailBucket['put'] = async (key, bytes, { httpMetadata }) => {
    await request(key, {
      method: 'PUT',
      headers: {
        'Content-Type': httpMetadata.contentType,
        'Cache-Control': httpMetadata.cacheControl
      },
      body: bytes
    })
  }

  return {
    put,
    checkpoint: {
      async load() {
        const response = await request(checkpointKey, { method: 'GET' })
        const after = await response?.text()
        if (after && !/^[0-9a-f]{16}(:[0-9a-f]{16})?$/.test(after))
          throw new Error('Invalid thumbnail backfill checkpoint')
        return after || undefined
      },
      async save(after = '') {
        await request(checkpointKey, {
          method: 'PUT',
          headers: {
            'Content-Type': 'text/plain',
            'Cache-Control': 'no-store'
          },
          body: after
        })
      }
    }
  }
}
