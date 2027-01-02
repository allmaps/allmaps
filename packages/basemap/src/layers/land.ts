import type {
  FillLayerSpecification,
  LineLayerSpecification
} from 'maplibre-gl'
import type { Palette } from '../colors.js'

export function parkLayers(
  layer: FillLayerSpecification,
  palette: Palette
): FillLayerSpecification[] {
  // Gardens include residential courtyards. Let the underlying land or park show through.
  const vegetation = [
    {
      id: 'lawns',
      kinds: ['grass', 'grassland', 'meadow'],
      color: palette.vegetation.lawn
    },
    {
      id: 'orchards_and_scrub',
      kinds: ['orchard', 'scrub'],
      color: palette.vegetation.scrub
    },
    {
      id: 'woods',
      kinds: ['wood', 'forest'],
      color: palette.vegetation.woods
    }
  ]
  return [
    {
      ...layer,
      paint: { ...layer.paint, 'fill-color': palette.vegetation.park },
      filter: [
        'in',
        'kind',
        'park',
        'national_park',
        'cemetery',
        'nature_reserve',
        'protected_area',
        'golf_course'
      ]
    },
    {
      ...layer,
      id: 'other_landcover',
      paint:
        palette.style === 'classic'
          ? {
              ...layer.paint,
              'fill-color': [
                'match',
                ['get', 'kind'],
                'sand',
                palette.protomaps.beach,
                'glacier',
                palette.landcover.glacier,
                palette.protomaps.industrial
              ]
            }
          : layer.paint,
      filter: [
        'in',
        'kind',
        'glacier',
        'sand',
        'military',
        'naval_base',
        'airfield'
      ]
    },
    ...vegetation.map(({ id, kinds, color }): FillLayerSpecification => ({
      ...layer,
      id,
      filter: ['in', 'kind', ...kinds],
      paint: { ...layer.paint, 'fill-color': color }
    }))
  ]
}

export function airportLines(
  layer: LineLayerSpecification
): LineLayerSpecification[] {
  const runway = layer.id === 'roads_runway'
  const center: LineLayerSpecification = {
    ...layer,
    minzoom: runway ? 10 : 11,
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': runway ? '#fcfdfc' : '#d7dcd8',
      'line-width': runway
        ? [
            'interpolate',
            ['exponential', 1.5],
            ['zoom'],
            10,
            0,
            11,
            3.5,
            17,
            46
          ]
        : [
            'interpolate',
            ['exponential', 1.4],
            ['zoom'],
            11,
            0,
            12,
            1.25,
            14,
            2.4,
            18,
            14
          ]
    }
  }
  if (!runway) return [center]
  return [
    {
      ...center,
      id: 'runway_edge',
      paint: {
        'line-color': '#d4d9d5',
        'line-gap-width': center.paint?.['line-width'],
        'line-width': 0.8
      }
    },
    center
  ]
}

export function borders(
  layer: LineLayerSpecification,
  colors: Palette['borders']
): LineLayerSpecification[] {
  const country = layer.id === 'boundaries_country'
  const border: LineLayerSpecification = {
    ...layer,
    filter: country
      ? ['<=', 'kind_detail', 2]
      : ['all', ['>', 'kind_detail', 2], ['<=', 'kind_detail', 4]],
    layout: { 'line-join': 'round' },
    paint: {
      'line-color': country ? colors.country : colors.region,
      'line-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        1,
        country ? 0.65 : 0.35,
        5,
        country ? 1.2 : 0.8,
        7,
        country ? 1.7 : 1.15,
        12,
        country ? 2.3 : 1.6,
        17,
        country ? 2.6 : 1.85
      ],
      'line-dasharray': country
        ? [
            'case',
            ['==', ['get', 'disputed'], true],
            ['literal', [3, 2]],
            ['literal', [1, 0]]
          ]
        : [4, 2]
    }
  }
  const halo: LineLayerSpecification = {
    ...border,
    id: layer.id + '_halo',
    paint: {
      ...border.paint,
      'line-opacity': 0.65,
      'line-color': colors.halo,
      'line-gap-width': border.paint?.['line-width'],
      'line-width': 0.8
    }
  }
  return [halo, border]
}
