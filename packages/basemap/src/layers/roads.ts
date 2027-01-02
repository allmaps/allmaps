import type {
  ExpressionSpecification,
  LayerSpecification,
  LineLayerSpecification
} from 'maplibre-gl'
import type { Palette } from '../colors.js'

type Width = NonNullable<LineLayerSpecification['paint']>['line-width']

const lightStreets = {
  surface: '#ffffff',
  edge: '#d0d4d1',
  highwayEdge: '#c8ceca',
  highwayMidpoint: '#afb7b4',
  regionalHighway: '#899896',
  regionalMajor: '#9eaaa7',
  regionalMinor: '#c0c8c5',
  path: '#cdd2cb',
  tunnel: '#e1e4df'
}

const surveyStreets = {
  ...lightStreets,
  edge: '#afb7b4',
  highwayEdge: '#afb7b4',
  regionalHighway: '#7d8f8c',
  regionalMajor: '#909f9c',
  regionalMinor: '#a3afac',
  path: '#abb4a5',
  tunnel: '#d2d6d3'
}

const streets = {
  light: lightStreets,
  survey: surveyStreets,
  classic: {
    ...lightStreets,
    edge: '#d8d1c2',
    highwayEdge: '#c2b9a5',
    highwayMidpoint: '#958a74',
    regionalHighway: '#a59c88',
    regionalMajor: '#a59c88',
    regionalMinor: '#d8d1c2',
    path: '#c9c4b1',
    tunnel: '#ded9cb'
  }
}

export function regionalHighways(
  source: string,
  style: Palette['style']
): LineLayerSpecification[] {
  const survey = style === 'survey'
  const streetColors = streets[style]
  // Motorways often continue as trunk roads through towns. At this scale
  // draw the entire route together, including ramps, bridges and tunnels.
  const highway: LineLayerSpecification = {
    id: 'regional_highways',
    type: 'line',
    source,
    'source-layer': 'roads',
    minzoom: survey ? 5 : 3.5,
    maxzoom: 12,
    filter: [
      'any',
      ['==', ['get', 'kind'], 'highway'],
      ['in', ['get', 'kind_detail'], ['literal', ['trunk', 'trunk_link']]]
    ],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': streetColors.surface,
      'line-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        5,
        survey ? 0.6 : 0.95,
        7,
        survey ? 1.07 : 1.18,
        8,
        1.55,
        9.5,
        2.15,
        12,
        2.3
      ],
      'line-opacity': [
        'interpolate',
        ['linear'],
        ['zoom'],
        survey ? 5 : 3.5,
        0,
        survey ? 7 : 4.25,
        1,
        10,
        1,
        12,
        0
      ]
    }
  }
  return [
    {
      ...highway,
      id: 'regional_highways_edge',
      paint: {
        ...highway.paint,
        'line-color': [
          'interpolate',
          ['linear'],
          ['zoom'],
          4,
          streetColors.highwayEdge,
          style === 'classic' ? 6 : 6.5,
          streetColors.highwayMidpoint,
          8,
          streetColors.regionalHighway
        ],
        'line-gap-width': highway.paint?.['line-width'],
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          5,
          survey ? 0.3 : 0.55,
          8,
          0.8,
          9.5,
          0.9
        ]
      }
    },
    highway
  ]
}

// The Protomaps roads source also contains railways, piers and runways.
export function isStreetLayer(id: string) {
  return (
    id.startsWith('regional_highways') ||
    /^roads_(bridges_|tunnels_)?(other|minor|major|link|highway)/.test(id)
  )
}

// Protomaps groups trunk through tertiary roads together. Scale both the
// center and the casing so smaller routes don't crowd regional maps.
function regionalWidth(
  trunk: number,
  primary: number,
  secondary: number,
  tertiary: number
): ExpressionSpecification {
  return [
    'match',
    ['get', 'kind_detail'],
    ['primary', 'primary_link'],
    primary,
    ['secondary', 'secondary_link'],
    secondary,
    ['tertiary', 'tertiary_link'],
    tertiary,
    trunk
  ]
}

function roadWidth(major: boolean, service: boolean): Width {
  return [
    'interpolate',
    ['exponential', 1.35],
    ['zoom'],
    5,
    0.3,
    7,
    major ? 0.6 : service ? 0.375 : 0.4,
    8,
    major ? regionalWidth(1.05, 0.86, 0.7, 0.6) : service ? 0.52 : 0.58,
    9.5,
    major ? regionalWidth(1.62, 1.3, 0.93, 0.65) : service ? 0.67 : 0.79,
    12,
    major ? 2.16 : service ? 1.14 : 1.44,
    // Rejoin the original street-level widths by zoom 14.
    14,
    major ? 2.983 : service ? 1.457 : 2.045,
    15,
    major ? 3.9 : service ? 1.85 : 2.7,
    17,
    major ? 6.5 : service ? 2.8 : 4.5,
    20,
    major ? 21 : service ? 8 : 14
  ]
}

export function addStreet(
  layer: LineLayerSpecification,
  style: Palette['style'],
  land: string,
  updated: LayerSpecification[],
  roadCenters: LineLayerSpecification[]
) {
  const streetColors = streets[style]
  const classic = style === 'classic'
  const bridge = layer.id.includes('bridges')
  const tunnel = layer.id.includes('tunnels')
  const highway = layer.id.includes('highway')
  const major = highway || layer.id.includes('major')
  const path = layer.id.endsWith('other')
  if (layer.id.includes('casing')) return
  const position: ExpressionSpecification = bridge
    ? ['has', 'is_bridge']
    : tunnel
      ? ['has', 'is_tunnel']
      : ['all', ['!', ['has', 'is_bridge']], ['!', ['has', 'is_tunnel']]]

  layer.layout = { 'line-join': 'round', 'line-cap': 'round' }
  if (path) {
    // Protomaps groups these drivable ways with pedestrian paths.
    const vehicleWay: ExpressionSpecification = [
      'in',
      ['get', 'kind_detail'],
      ['literal', ['busway', 'living_street', 'track']]
    ]
    const width: Width = [
      'interpolate',
      ['linear'],
      ['zoom'],
      12,
      0.5,
      15,
      1.15,
      18,
      2,
      20,
      3.2
    ]
    const paths: LineLayerSpecification = {
      ...layer,
      filter: [
        'all',
        position,
        ['in', ['get', 'kind'], ['literal', ['other', 'path']]],
        ['!=', ['get', 'kind_detail'], 'pier'],
        ['!', vehicleWay]
      ],
      paint: {
        'line-width': width,
        'line-color': tunnel ? streetColors.tunnel : streetColors.path
      }
    }
    if (!tunnel) {
      updated.push({
        ...paths,
        id: paths.id + '_edge',
        layout: {
          'line-join': 'round',
          'line-cap': bridge ? 'butt' : 'round'
        },
        paint: {
          'line-color': land,
          'line-opacity': bridge ? 1 : 0.65,
          'line-gap-width': width,
          'line-width': bridge
            ? 1
            : ['interpolate', ['linear'], ['zoom'], 13, 0, 16, 0.65, 19, 1.3]
        }
      })
    }
    updated.push(paths)
    layer.id += '_vehicle'
    layer.filter = ['all', position, vehicleWay]
  } else if (layer.id === 'roads_link') {
    layer.filter = ['all', position, ['has', 'is_link']]
  }

  // At regional scales a bridge is part of the same continuous route.
  if (bridge && major) layer.minzoom = 0
  const width = roadWidth(major, path || layer.id.endsWith('service'))
  layer.paint = {
    'line-width': width,
    'line-color': tunnel ? streetColors.tunnel : streetColors.surface
  }
  if (!classic && !tunnel) {
    layer.paint['line-color'] = [
      'interpolate',
      ['linear'],
      ['zoom'],
      major ? 7 : 8,
      streetColors.edge,
      major ? 8 : 11,
      streetColors.surface
    ]
  }
  if (tunnel) {
    if (!classic && major) {
      layer.paint['line-color'] = [
        'interpolate',
        ['linear'],
        ['zoom'],
        12,
        '#acb4b1',
        14,
        streetColors.tunnel
      ]
    }
    updated.push(layer)
    return
  }
  const regionalEdge = highway
    ? streetColors.regionalHighway
    : major
      ? streetColors.regionalMajor
      : streetColors.regionalMinor
  updated.push({
    ...layer,
    id: layer.id + '_edge',
    layout: { 'line-join': 'round', 'line-cap': bridge ? 'butt' : 'round' },
    paint: {
      'line-color':
        classic && !major
          ? streetColors.edge
          : [
              'interpolate',
              ['linear'],
              ['zoom'],
              classic ? 6 : 7,
              streetColors.edge,
              8,
              regionalEdge,
              12,
              regionalEdge,
              classic ? 15 : 14,
              streetColors.edge
            ],
      'line-gap-width': width,
      'line-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        7,
        0,
        8,
        major ? regionalWidth(0.62, 0.5, 0.35, 0.2) : 0,
        9.5,
        major ? regionalWidth(0.75, 0.6, 0.42, 0.27) : 0.2,
        12,
        highway ? 0.9 : major ? 0.78 : 0.5,
        14,
        major ? 0.775 : 0.55,
        17,
        major ? 0.95 : 0.7,
        20,
        major ? 1.45 : 1
      ]
    }
  })
  if (bridge) updated.push(layer)
  else roadCenters.push(layer)
}
