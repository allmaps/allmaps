import { layers } from '@protomaps/basemaps'
import type { LayerSpecification, LineLayerSpecification } from 'maplibre-gl'
import { flavor, type Palette } from './colors.js'
import { parkLayers, airportLines, borders } from './layers/land.js'
import { styleLabel } from './layers/labels.js'
import { railLayers } from './layers/rail.js'
import { addStreet, isStreetLayer, regionalHighways } from './layers/roads.js'

export function basemapLayers(
  palette: Palette,
  lang: string
): LayerSpecification[] {
  const { land, building, water, style } = palette
  const survey = style === 'survey'
  const updated: LayerSpecification[] = []
  const administrative: LineLayerSpecification[] = []
  const roadCenters: LineLayerSpecification[] = []
  const runways: LineLayerSpecification[] = []
  for (const layer of layers('protomaps', flavor(palette), { lang })) {
    if (
      layer.id === 'roads_oneway' ||
      layer.id === 'roads_shields' ||
      (!survey && layer.id === 'address_label')
    ) {
      continue
    }
    if (layer.id === 'landcover' && layer.type === 'fill') {
      // Regional cover ends at tile zoom 7 as detailed land use takes over.
      layer.paint = {
        ...layer.paint,
        'fill-opacity': [
          'interpolate',
          ['linear'],
          ['zoom'],
          3,
          0.5,
          6,
          0.85,
          8,
          0
        ]
      }
    }
    if (layer.type === 'line' && layer.id === 'water_stream' && survey) {
      layer.filter = ['in', 'kind', 'stream', 'ditch', 'drain']
      layer.paint = {
        'line-color': '#73b8c0',
        'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0.9, 18, 2]
      }
    }

    if (survey && layer.id === 'water') {
      // Draw narrow canals without running centerlines through canal polygons.
      updated.push({
        id: 'canals',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'water',
        filter: ['==', 'kind', 'canal'],
        minzoom: 11,
        paint: {
          'line-color': water,
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 16, 2]
        }
      })
    }
    if (layer.type === 'fill' && layer.id === 'landuse_park') {
      updated.push(...parkLayers(layer, palette))
      continue
    }
    if (layer.type === 'line' && layer.id === 'roads_runway') {
      runways.push(...airportLines(layer))
      continue
    }
    if (layer.type === 'line' && layer.id === 'roads_taxiway') {
      updated.push(...airportLines(layer), ...runways)
      continue
    }
    if (layer.type === 'fill' && layer.id === 'landuse_runway') {
      layer.paint = {
        'fill-color': [
          'match',
          ['get', 'kind'],
          'runway',
          '#fcfdfc',
          '#d7dcd8'
        ],
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, 1]
      }
    }
    if (layer.type === 'line' && layer['source-layer'] === 'boundaries') {
      administrative.unshift(...borders(layer, palette.borders))
      if (layer.id === 'boundaries') {
        updated.push({
          ...layer,
          id: 'local_boundaries',
          filter: ['>', 'kind_detail', 4],
          paint: {
            ...layer.paint,
            'line-color': palette.borders.local,
            'line-width': 0.65
          }
        })
      }
      continue
    }

    if (layer.type === 'symbol') {
      if (survey && layer.id === 'roads_labels_minor') {
        updated.push({
          id: 'landmarks',
          type: 'symbol',
          source: 'protomaps',
          'source-layer': 'pois',
          minzoom: 14,
          filter: [
            'in',
            'kind',
            'station',
            'railway_station',
            'place_of_worship',
            'monument',
            'townhall'
          ],
          layout: {
            'text-field': ['get', 'name'],
            'text-font': ['Roboto Medium'],
            'text-size': 13,
            'text-max-width': 10,
            'text-padding': 4
          },
          paint: {
            'text-color': '#79583e',
            'text-halo-color': land,
            'text-halo-width': 1.5
          }
        })
      }
      styleLabel(layer, survey, land)
    }
    if (layer.id === 'roads_rail' && layer.type === 'line') {
      // Draw all street centers over their edges to keep junctions open.
      updated.push(
        ...roadCenters,
        ...regionalHighways(layer.source, style),
        ...railLayers(layer, palette.rail)
      )
      continue
    }
    if (layer.id === 'buildings' && layer.type === 'fill') {
      layer.filter = ['==', 'kind', 'building']
      layer.paint = {
        // Houseboats share the building layer. Let a little water show through.
        'fill-color':
          style === 'classic'
            ? building
            : [
                'interpolate',
                ['linear'],
                ['zoom'],
                12,
                survey ? '#dcd7cb' : '#dddedb',
                14,
                building
              ],
        'fill-opacity': [
          'interpolate',
          ['linear'],
          ['zoom'],
          12,
          0,
          13,
          survey ? 0.3 : 0.2,
          14,
          survey ? 0.75 : 0.6,
          15,
          survey ? 0.92 : 0.84
        ],
        'fill-outline-color': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13,
          building,
          16,
          palette.buildingOutline
        ]
      }
      if (survey) {
        // Use a separate stroke so building corners stay legible on high-DPI screens.
        delete layer.paint['fill-outline-color']
        updated.push(layer, {
          id: 'building_outlines',
          type: 'line',
          source: layer.source,
          'source-layer': layer['source-layer'],
          filter: layer.filter,
          minzoom: 14,
          layout: { 'line-join': 'miter' },
          paint: {
            'line-color': '#968f83',
            'line-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1],
            'line-width': [
              'interpolate',
              ['linear'],
              ['zoom'],
              15,
              0.6,
              18,
              1,
              21,
              1.4
            ]
          }
        })
        continue
      }
    }
    if (layer.type !== 'line' || !isStreetLayer(layer.id)) {
      updated.push(layer)
      continue
    }

    addStreet(layer, style, land, updated, roadCenters)
  }
  const firstLabel = updated.findIndex((layer) => layer.type === 'symbol')
  updated.splice(
    firstLabel < 0 ? updated.length : firstLabel,
    0,
    ...administrative
  )
  return updated
}
