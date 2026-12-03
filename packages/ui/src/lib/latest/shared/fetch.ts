import { AnnotationMetadataSchema, parseAnnotation } from '@allmaps/annotation'
import { getMapQueryCredentials } from '@allmaps/stdlib'

type LatestMapsOptions = {
  count: number
  mapsApiBaseUrl: string
  annotationsApiBaseUrl: string
  organizationSlug?: string
}

export async function fetchLatestMaps(
  {
    count,
    mapsApiBaseUrl,
    annotationsApiBaseUrl,
    organizationSlug
  }: LatestMapsOptions,
  fetch: typeof globalThis.fetch = globalThis.fetch
): Promise<unknown[]> {
  const baseUrl = organizationSlug ? annotationsApiBaseUrl : mapsApiBaseUrl
  const path = organizationSlug
    ? `/organizations/${encodeURIComponent(organizationSlug)}`
    : '/maps'
  const url = new URL(`${baseUrl.replace(/\/$/, '')}${path}`)
  url.searchParams.set('limit', String(count))

  const response = await fetch(url, {
    credentials: getMapQueryCredentials(count)
  })

  if (!response.ok) {
    throw new Error(`Error fetching latest maps: ${response.status}`)
  }

  const data: unknown = await response.json()
  if (organizationSlug) {
    const maps = parseAnnotation(data)
    const items =
      data &&
      typeof data === 'object' &&
      'items' in data &&
      Array.isArray(data.items)
        ? data.items
        : [data]
    return maps.map((map, index) => {
      const item = items[index]
      const metadata = AnnotationMetadataSchema.safeParse({
        hasVersion: item?.hasVersion,
        allmapsAnalysis: item?.body?.allmapsAnalysis
      }).data
      return {
        ...map,
        ...(metadata?.hasVersion && { hasVersion: metadata.hasVersion }),
        ...(metadata?.allmapsAnalysis && {
          allmapsAnalysis: metadata.allmapsAnalysis
        })
      }
    })
  }
  if (!Array.isArray(data)) {
    throw new Error('Invalid response')
  }
  return data
}
