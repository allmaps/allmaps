import { serviceBaseUrl } from '@allmaps/api-shared/service-auth'
import type { LiveEnv } from '@allmaps/env/live'

export function createThumbnailPublisher(
  env: Pick<
    LiveEnv,
    'PUBLIC_REST_BASE_URL' | 'LIVE_IMPORT_SECRET' | 'THUMBNAILS_ENABLED'
  >
) {
  if (!env.THUMBNAILS_ENABLED) return
  const secret = env.LIVE_IMPORT_SECRET
  if (!secret)
    throw new Error('Thumbnail processing requires LIVE_IMPORT_SECRET')
  const url = serviceBaseUrl(env.PUBLIC_REST_BASE_URL)
  if (!url) throw new Error('Thumbnail processing requires HTTPS or local HTTP')
  const base = url.href.replace(/\/+$/, '')

  return async (imageId: string) => {
    const response = await fetch(
      `${base}/internal/thumbnails/${encodeURIComponent(imageId)}`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}` },
        redirect: 'error',
        signal: AbortSignal.timeout(30_000)
      }
    )
    if (response.status !== 202)
      throw new Error(`REST thumbnail request failed (HTTP ${response.status})`)
  }
}
