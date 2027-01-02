import type { LineLayerSpecification } from 'maplibre-gl'
import type { Palette } from '../colors.js'

export function railLayers(
  layer: LineLayerSpecification,
  rail: Palette['rail']
) {
  const result: LineLayerSpecification[] = []
  for (const main of [false, true]) {
    const track: LineLayerSpecification = {
      ...layer,
      id: main ? 'main_rail' : 'local_rail',
      minzoom: main ? 13 : 16,
      filter: [
        'all',
        ['==', ['get', 'kind'], 'rail'],
        ['!', ['has', 'is_tunnel']],
        [
          '!',
          ['in', ['get', 'kind_detail'], ['literal', ['subway', 'disused']]]
        ],
        [
          '==',
          main,
          [
            'all',
            ['==', ['get', 'kind_detail'], 'rail'],
            ['!', ['has', 'service']]
          ]
        ]
      ],
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': main ? rail.main : rail.local,
        'line-opacity': [
          'interpolate',
          ['linear'],
          ['zoom'],
          main ? 13 : 16,
          0,
          main ? 14 : 17,
          main ? 0.95 : 0.8
        ],
        'line-width': main
          ? ['interpolate', ['linear'], ['zoom'], 13, 1, 16, 2.35, 20, 3.9]
          : 1.8
      }
    }
    result.push(track)
    if (!main) continue
    result.push({
      ...track,
      id: track.id + '_dashes',
      paint: {
        ...track.paint,
        'line-color': rail.dashes,
        'line-dasharray': [3, 3],
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          13,
          0.5,
          16,
          1.25,
          20,
          2.6
        ]
      }
    })
  }
  return result
}
