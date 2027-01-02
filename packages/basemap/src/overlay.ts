import type {
  LineLayerSpecification,
  StyleSpecification,
  SymbolLayerSpecification
} from 'maplibre-gl'
import { placeHalo } from './layers/labels.js'
import { isStreetLayer } from './layers/roads.js'

/** Insert historical imagery before this layer when using Overlay. */
export const overlayLayerId = 'overlay_building_fill'

export function overlayLayers(
  lightLayers: StyleSpecification['layers']
): StyleSpecification['layers'] {
  const footprints = {
    source: 'protomaps',
    'source-layer': 'buildings',
    minzoom: 13,
    filter: ['==', 'kind', 'building']
  } satisfies Pick<
    LineLayerSpecification,
    'source' | 'source-layer' | 'minzoom' | 'filter'
  >

  // A pale under-stroke keeps the outline legible over dark printed ink.
  // Fade both strokes at city scale, where adjacent footprints nearly touch.
  const buildings: LineLayerSpecification = {
    ...footprints,
    id: 'overlay_buildings',
    type: 'line',
    layout: { 'line-join': 'miter' },
    paint: {
      'line-color': '#232867',
      'line-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        13,
        0.6,
        15,
        0.85,
        17,
        1.2,
        20,
        1.6
      ],
      'line-opacity': [
        'interpolate',
        ['linear'],
        ['zoom'],
        13,
        0,
        15,
        0.6,
        17,
        0.93
      ]
    }
  }

  const labels: SymbolLayerSpecification[] = []
  for (const layer of lightLayers) {
    if (layer.type !== 'symbol') continue
    const street = layer.id.startsWith('roads_labels_')
    if (!street && layer['source-layer'] !== 'places') continue

    // Keep modern names legible over the printed map.
    const label = { ...layer }
    if (street) label.layout = { ...layer.layout, 'symbol-spacing': 350 }
    label.paint = {
      ...layer.paint,
      'text-color': street ? '#414966' : '#232867',
      ...(street
        ? {
            'text-halo-color': '#ffffff',
            'text-halo-width': 1.8,
            'text-halo-blur': 0.6
          }
        : placeHalo('#ffffff'))
    }
    labels.push(label)
  }

  return [
    {
      id: 'background',
      type: 'background',
      paint: { 'background-color': '#ffffff' }
    },
    {
      ...footprints,
      id: overlayLayerId,
      type: 'fill',
      paint: {
        'fill-antialias': false,
        'fill-color': '#e0efff',
        'fill-opacity': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13,
          0,
          15,
          0.07,
          17,
          0.13
        ]
      }
    },
    {
      ...buildings,
      id: 'overlay_building_halo',
      paint: {
        'line-color': '#ffffff',
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13,
          1,
          15,
          1.7,
          17,
          2.8,
          20,
          3.6
        ],
        'line-opacity': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13,
          0,
          15,
          0.3,
          17,
          0.6
        ]
      }
    },
    buildings,
    ...lightLayers.filter((layer) => isStreetLayer(layer.id)),
    ...labels
  ]
}
