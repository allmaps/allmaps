import type { Map, StyleSpecification } from 'maplibre-gl'
import { overlayLayerId } from './overlay.js'

const mapterhorn = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'
const attribution =
  "<a href='https://mapterhorn.com/attribution/'>© Mapterhorn</a>"

const TERRAIN_COLORS = {
  hillshade_shadow_color: 'rgba(76, 63, 34, 1)',
  hillshade_accent_color: 'rgba(98, 105, 189, 1)',
  contour_line_color: 'black'
}

// Loading the optional browser-only contour module lazily keeps style generation
// usable in Node. A pending request can be superseded or cancelled by the UI.
const pending = new WeakMap<Map, symbol>()

/**
 * Add Mapterhorn hillshade and contours to a MapLibre map.
 * @param map Map using an Allmaps basemap.
 * @param maplibregl MapLibre module namespace.
 * @param tiles Optional Terrarium tile URL template.
 * @returns Resolves after insertion or cancellation.
 */
export async function addTerrain(
  map: Map,
  maplibregl: Pick<typeof import('maplibre-gl'), 'addProtocol'>,
  tiles?: string
) {
  if (map.getSource('terrain')) return
  const request = Symbol()
  pending.set(map, request)
  // The insertion layer is ready at style.load. Other sources can still be
  // loading tiles long after the map's one-time load event.
  const styleReady =
    map.getLayer('water') || map.getLayer(overlayLayerId)
      ? undefined
      : map.once('style.load')
  const { default: mlcontour } = await import('maplibre-contour')
  if (styleReady) await styleReady
  if (pending.get(map) !== request) return
  pending.delete(map)
  const demSource = new mlcontour.DemSource({
    url: tiles || mapterhorn,
    maxzoom: 13
  })

  demSource.setupMaplibre(maplibregl)

  const before = map.getLayer('water') ? 'water' : overlayLayerId
  map.addSource('terrain', {
    type: 'raster-dem',
    tiles: [demSource.sharedDemProtocolUrl],
    maxzoom: 13,
    encoding: 'terrarium',
    attribution
  })

  map.addSource('contour-source', {
    type: 'vector',
    tiles: [
      demSource.contourProtocolUrl({
        thresholds: {
          // zoom: [minor, major]
          11: [50, 200],
          12: [30, 120],
          14: [20, 80],
          15: [10, 40]
        },
        // optional, override vector tile parameters:
        contourLayer: 'contours',
        elevationKey: 'ele',
        levelKey: 'level',
        extent: 4096,
        buffer: 1
      })
    ],
    maxzoom: 15
  })

  map.addLayer(
    {
      id: 'hillshade',
      type: 'hillshade',
      source: 'terrain',
      paint: {
        'hillshade-exaggeration': 0.33,
        'hillshade-shadow-color': TERRAIN_COLORS.hillshade_shadow_color,
        'hillshade-accent-color': TERRAIN_COLORS.hillshade_accent_color
      }
    },
    before
  )

  map.addLayer(
    {
      id: 'contour-lines',
      type: 'line',
      source: 'contour-source',
      'source-layer': 'contours',
      filter: ['>', ['get', 'ele'], 100],
      paint: {
        // level = highest index in thresholds array the elevation is a multiple of
        'line-width': ['match', ['get', 'level'], 1, 1, 0.5],
        'line-color': TERRAIN_COLORS.contour_line_color,
        'line-opacity': 0.1
      }
    },
    before
  )
}

/**
 * Remove terrain and cancel any pending terrain request.
 * @param map Map passed to addTerrain.
 * @returns Nothing.
 */
export function removeTerrain(map: Map) {
  if (pending.delete(map) || !map.getSource('terrain')) return
  map.removeLayer('contour-lines')
  map.removeLayer('hillshade')
  map.removeSource('contour-source')
  map.removeSource('terrain')
}

/**
 * Add Mapterhorn hillshade before creating the map.
 * @param style Basemap style to modify in place.
 * @returns Nothing.
 */
export function addRelief(style: StyleSpecification) {
  if (style.sources.mapterhorn) return
  style.sources.mapterhorn = {
    type: 'raster-dem',
    tiles: [mapterhorn],
    tileSize: 512,
    maxzoom: 13,
    encoding: 'terrarium',
    attribution
  }
  const water = style.layers.findIndex((layer) => layer.id === 'water')
  const index =
    water >= 0
      ? water
      : style.layers.findIndex((layer) => layer.type !== 'background')
  style.layers.splice(index, 0, {
    id: 'mapterhorn-relief',
    type: 'hillshade',
    source: 'mapterhorn',
    paint: {
      'hillshade-exaggeration': 0.33,
      'hillshade-shadow-color': '#4c5150',
      'hillshade-highlight-color': '#ffffff',
      'hillshade-accent-color': '#81888a'
    }
  })
}
