import type { GeoreferencedMap } from '@allmaps/annotation'
import type { Db } from '@allmaps/db'
import { resolveImageServices } from './queries/iiif.js'
import { serviceBaseUrl } from './service-auth.js'
import { ResponseError } from './shared/errors.js'

export function parseMapOverwrite(url: string) {
  // Live receives a relative URL. Read all values so duplicates cannot enable overwrites.
  const values = new URL(url, 'http://localhost').searchParams.getAll(
    'overwrite'
  )
  if (values.length === 0) return true
  if (values.length === 1 && (values[0] === 'true' || values[0] === 'false'))
    return values[0] === 'true'
  throw new ResponseError('Specify overwrite once as true or false', 400)
}

export async function resolveMapImages(db: Db, maps: GeoreferencedMap[]) {
  const serviceUris = new Set(
    maps
      .filter((map) => map.resource.type !== 'Canvas')
      .map((map) => map.resource.id)
  )
  for (const uri of serviceUris) await resolveImageServices(db, [uri])
}

type LiveImportConfig = {
  PUBLIC_LIVE_BASE_URL: string
  LIVE_IMPORT_SECRET?: string
}

// REST also exposes these service/configuration errors on the synchronous PATCH route.
export class LiveImportError extends ResponseError {}

export function liveMapTarget(env: LiveImportConfig, mapId?: string) {
  if (!env.LIVE_IMPORT_SECRET)
    throw new LiveImportError('Georeference imports are not configured', 503)
  const url = serviceBaseUrl(env.PUBLIC_LIVE_BASE_URL)
  if (!url)
    throw new LiveImportError('Live imports require HTTPS or local HTTP', 503)
  url.pathname = url.pathname.replace(/\/+$/, '') + '/maps'
  if (mapId !== undefined) url.pathname += '/' + encodeURIComponent(mapId)
  return {
    url: url.href,
    method: mapId === undefined ? 'POST' : 'PATCH',
    secret: env.LIVE_IMPORT_SECRET
  }
}

export async function saveMapsToLive(
  target: ReturnType<typeof liveMapTarget>,
  maps: GeoreferencedMap | GeoreferencedMap[]
) {
  const response = await fetch(target.url, {
    method: target.method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${target.secret}`
    },
    redirect: 'manual',
    body: JSON.stringify(maps)
  })

  if (response.status >= 300 && response.status < 400) {
    throw new LiveImportError('Live import returned a redirect', 502)
  }
  if (response.status === 401 || response.status === 403) {
    throw new LiveImportError('Live import authentication failed', 502)
  }
  if (response.status === 503) {
    throw new LiveImportError('Georeference imports are unavailable', 503)
  }

  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new ResponseError(
      (data as { error?: string }).error ?? `Live API error ${response.status}`,
      response.status
    )
  }
  return (await response.json()) as object | object[]
}
