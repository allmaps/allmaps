import { GeocodeEarthGeocoderProvider } from '$lib/shared/geocoder/providers/geocode-earth.js'
import { WorldHistoricalGazetteerGeocoderProvider } from '$lib/shared/geocoder/providers/world-historical-gazetteer.js'

import type { GeocoderGeoJsonFeature } from '$lib/shared/geocoder/types.js'

export {
  GeocodeEarthGeocoderProvider,
  WorldHistoricalGazetteerGeocoderProvider
}

export type { GeocoderGeoJsonFeature }

export { default as Geocoder } from './components/ui/geocoder/geocoder.svelte'
export {
  createGeocodeEarthProvider,
  type PlaceSearchProvider
} from './shared/geocoder/place-search.js'
