import type {
  ExpressionSpecification,
  SymbolLayerSpecification
} from 'maplibre-gl'

function isCaseExpression(value: unknown): value is ExpressionSpecification {
  return Array.isArray(value) && value[0] === 'case' && value.length >= 4
}

export function styleLabel(
  layer: SymbolLayerSpecification,
  survey: boolean,
  land: string
) {
  if (layer.id === 'places_locality') layer.maxzoom = 17
  if (layer.id === 'places_subplace') layer.maxzoom = survey ? 16 : 15
  if (layer.id === 'roads_labels_minor') layer.minzoom = survey ? 14 : 15
  if (layer.id === 'water_waterway_label')
    layer.filter = ['in', 'kind', 'river', 'stream', 'canal']
  if (layer['source-layer'] === 'places') {
    // The land-colored halo blends into flat areas and masks shadows on slopes.
    layer.paint = {
      ...layer.paint,
      'text-halo-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        5,
        1.5,
        8,
        2.2,
        12,
        2.2,
        15,
        1.5
      ],
      'text-halo-blur': 0.7
    }
  }
  if (layer.id === 'places_locality') {
    // Keep the same symbol across tile zooms so towns don't fade out and
    // back in while the street-level tiles load.
    const smallSettlement: ExpressionSpecification = [
      'in',
      ['get', 'kind_detail'],
      ['literal', ['town', 'village', 'hamlet']]
    ]
    layer.filter = [
      'all',
      ['==', ['get', 'kind'], 'locality'],
      ['any', ['<', ['zoom'], 15], smallSettlement]
    ]
    const layout = layer.layout
    if (layout) {
      // Protomaps' locality size scale ends at zoom 15. Ease smaller
      // settlements into their street-level size over the final zoom.
      const size = layout['text-size']
      if (
        Array.isArray(size) &&
        size[0] === 'interpolate' &&
        size.at(-2) === 15
      ) {
        const lastSize = size.at(-1)
        if (isCaseExpression(lastSize)) {
          size.splice(-2, 2, 14, lastSize, 15, [
            'case',
            smallSettlement,
            14,
            lastSize
          ])
        }
      }
      // Give villages room to share the map before street labels appear.
      layout['text-padding'] = [
        'interpolate',
        ['linear'],
        ['zoom'],
        5,
        3,
        7,
        6,
        9,
        4,
        11,
        4,
        12,
        11,
        14,
        11,
        15,
        6
      ]
      const font = layout['text-font']
      if (isCaseExpression(font)) {
        layout['text-font'] = [
          'step',
          ['zoom'],
          font,
          15,
          ['literal', ['Roboto Medium']]
        ]
      }
    }
    return
  }
  if (layer.id.startsWith('roads_labels_')) {
    const major = layer.id === 'roads_labels_major'
    const size = survey ? 13 : 12
    layer.layout = {
      ...layer.layout,
      'text-size': [
        'interpolate',
        ['linear'],
        ['zoom'],
        13,
        size,
        16,
        size + (major ? 2 : 1),
        19,
        size + (major ? 3 : 2)
      ]
    }
    layer.paint = {
      ...layer.paint,
      'text-color': survey
        ? major
          ? '#4e595e'
          : '#606b70'
        : major
          ? '#696f72'
          : '#797d7c',
      'text-halo-color': '#fdfdfa',
      'text-halo-width': 1.5,
      'text-halo-blur': 0.4
    }
  }
  if (survey) {
    if (layer.id === 'water_waterway_label') {
      layer.layout = { ...layer.layout, 'text-size': 13 }
      layer.paint = { ...layer.paint, 'text-color': '#386f76' }
    }
    if (layer.id === 'address_label') {
      layer.layout = {
        ...layer.layout,
        'text-font': ['Roboto Regular'],
        'text-size': 12
      }
      layer.paint = {
        ...layer.paint,
        'text-color': '#716a61',
        'text-halo-color': land
      }
    }
  }
}
