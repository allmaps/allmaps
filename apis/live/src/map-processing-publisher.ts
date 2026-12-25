import type { ProcessingLane } from '@allmaps/api-shared/processing'
import { serviceBaseUrl } from '@allmaps/api-shared/service-auth'
import type { LiveEnv } from '@allmaps/env/live'

export function createThumbnailPublisher(
  env: Pick<
    LiveEnv,
    'PUBLIC_REST_BASE_URL' | 'LIVE_IMPORT_SECRET' | 'THUMBNAILS_ENABLED'
  >
) {
  if (!env.THUMBNAILS_ENABLED) return
  return createPublisher(env, 'thumbnails')
}

export function createAnalysisPublisher(
  env: Pick<LiveEnv, 'PUBLIC_REST_BASE_URL' | 'LIVE_IMPORT_SECRET'>
) {
  if (env.LIVE_IMPORT_SECRET) return createPublisher(env, 'map-analysis')
}

function createPublisher(
  env: Pick<LiveEnv, 'PUBLIC_REST_BASE_URL' | 'LIVE_IMPORT_SECRET'>,
  process: 'thumbnails' | 'map-analysis'
) {
  const secret = env.LIVE_IMPORT_SECRET
  if (!secret) throw new Error('Map processing requires LIVE_IMPORT_SECRET')
  const url = serviceBaseUrl(env.PUBLIC_REST_BASE_URL)
  if (!url) throw new Error('Map processing requires HTTPS or local HTTP')
  const base = url.href.replace(/\/+$/, '')

  return async (imageId: string, lane: ProcessingLane = 'interactive') => {
    const response = await fetch(
      `${base}/internal/${process}/${encodeURIComponent(imageId)}`,
      {
        method: 'POST',
        headers: {
          'X-Allmaps-Processing': lane,
          Authorization: `Bearer ${secret}`
        },
        redirect: 'error',
        signal: AbortSignal.timeout(30_000)
      }
    )
    if (response.status !== 202)
      throw new Error(
        `REST ${process} request failed (HTTP ${response.status})`
      )
  }
}
