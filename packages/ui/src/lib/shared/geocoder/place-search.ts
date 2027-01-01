import { GeocodeEarthGeocoderProvider } from './providers/geocode-earth.js'
import type { GeocoderGeoJsonFeature } from './types.js'

export type PlaceSearchProvider = {
  search(query: string, signal: AbortSignal): Promise<GeocoderGeoJsonFeature[]>
}

function placeLabel({
  label,
  region,
  region_a: abbreviation
}: {
  label: string
  region?: string
  region_a?: string
}) {
  if (!region || !abbreviation) return label
  const parts = label.split(', ')
  const index = parts.lastIndexOf(abbreviation)
  if (index <= 0) return label
  parts[index] = region
  return parts.join(', ')
}

export function createGeocodeEarthProvider(
  apiKey: string
): PlaceSearchProvider {
  const provider = new GeocodeEarthGeocoderProvider(apiKey)
  const { id, label } = provider
  return {
    async search(query, signal) {
      const url = new URL(provider.getFetchFeaturesUrl(''))
      url.searchParams.set('text', query)
      const response = await fetch(url, { signal })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)

      const { features } = await response.json()
      if (!Array.isArray(features)) throw new Error('Expected place features')

      return provider.transformFeatures(features).map((feature) => ({
        ...feature,
        properties: {
          id: `${id}:${feature.properties.id}`,
          provider: { id, label },
          data: { ...feature.properties, label: placeLabel(feature.properties) }
        }
      }))
    }
  }
}
