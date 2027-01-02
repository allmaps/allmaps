import type { BasemapStyle } from '@allmaps/basemap'
import type { RasterSourceSpecification } from 'maplibre-gl'

export type View = { center: [number, number]; zoom: number }

export const locations: Record<string, View> = {
  Amsterdam: { center: [4.8887, 52.3678], zoom: 15.65 },
  'Swiss Alps': { center: [8.0345, 46.6303], zoom: 12.5 },
  Kyoto: { center: [135.77, 35.01], zoom: 14.5 }
}

export const historicalMap = {
  type: 'raster',
  tiles: ['https://allmaps.xyz/maps/eaa990689f45a090/{z}/{x}/{y}.webp'],
  bounds: [4.817, 52.3322, 4.9673, 52.422],
  tileSize: 256,
  maxzoom: 17,
  attribution:
    '<a href="https://viewer.allmaps.org/?url=https://annotations.allmaps.org/maps/eaa990689f45a090">Universiteitsbibliotheek van Amsterdam</a>'
} satisfies RasterSourceSpecification

export function formatUsage(
  style: BasemapStyle = 'light',
  labels = true,
  relief = false,
  historical = false,
  view = locations.Amsterdam
) {
  const imports = ['basemapStyle']
  if (relief) imports.push('addRelief')
  if (historical) imports.push('overlayLayerId')
  const options = [`style: '${style}'`]
  if (!labels) options.push('labels: false')

  const imagery = historical
    ? `

map.on('load', () => {
  map.addSource('amsterdam', {
    type: 'raster',
    tiles: ['${historicalMap.tiles[0]}'],
    bounds: [${historicalMap.bounds.join(', ')}],
    tileSize: ${historicalMap.tileSize},
    maxzoom: ${historicalMap.maxzoom},
    attribution: '${historicalMap.attribution}'
  })
  map.addLayer(
    { id: 'historical-map', type: 'raster', source: 'amsterdam' },
    overlayLayerId
  )
})`
    : ''

  return `import { Map, NavigationControl, setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { ${imports.join(', ')} } from '@allmaps/basemap'

setWorkerUrl(workerUrl)

const style = basemapStyle({ ${options.join(', ')} })${relief ? '\naddRelief(style)' : ''}

const map = new Map({
  container: 'map',
  center: [${view.center.join(', ')}],
  zoom: ${view.zoom},
  style
})

map.addControl(new NavigationControl({ showCompass: false }))${imagery}`
}
