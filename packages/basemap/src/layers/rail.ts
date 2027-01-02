import type { LineLayerSpecification } from 'maplibre-gl'
export function railLayers(layer: LineLayerSpecification, survey: boolean) {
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
        'line-color': survey
          ? main
            ? '#a7afad'
            : '#bcc4bf'
          : main
            ? '#d9dcda'
            : '#dadeda',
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
        'line-color': '#f3f5f2',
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
