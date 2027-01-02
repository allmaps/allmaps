import { WHITE, type Flavor } from '@protomaps/basemaps'

// Muted tints of the Allmaps UI palette in packages/tailwind/src/colors.ts.
// Blue for water, green for vegetation and warm yellow for land and buildings.
// Keep the colors static so MapLibre can use the style without the UI stylesheet.
const light = {
  survey: false,
  land: '#f5f4f2',
  water: '#c6d2d3',
  park: '#e0e7e3',
  wood: '#d6deda',
  building: '#e6e5e1',
  landcover: {
    forest: '#dee6e2',
    grassland: '#e9efec',
    scrub: '#e2ebe6',
    farmland: '#f4f2ee',
    urban_area: '#e7e6e3',
    barren: '#edeae2',
    glacier: '#ffffff'
  }
}

export const palettes = {
  light,
  survey: {
    ...light,
    survey: true,
    land: '#fbf9f5',
    water: '#aad5da',
    park: '#d5eade',
    wood: '#c9ddd2',
    building: '#e8e2d4',
    landcover: {
      forest: '#cfe5d9',
      grassland: '#e2f1e9',
      scrub: '#d8ebe1',
      farmland: '#f9f4e6',
      urban_area: '#eae4d7',
      barren: '#f1e9d3',
      glacier: '#ffffff'
    }
  }
}

export type Palette = (typeof palettes)[keyof typeof palettes]

export function flavor(palette: Palette): Flavor {
  const { land, park, wood, building, water, survey } = palette
  return {
    ...WHITE,
    aerodrome: '#e9ece8',
    runway: '#fcfdfc',
    landcover: palette.landcover,
    background: land,
    earth: land,
    water,
    pier: land,
    park_a: park,
    park_b: park,
    wood_a: wood,
    wood_b: wood,
    scrub_a: park,
    scrub_b: park,
    zoo: park,
    industrial: '#efefeb',
    school: land,
    hospital: land,
    pedestrian: '#fbfaf7',
    beach: '#eee9dc',
    buildings: building,
    boundaries: '#a9aaa9',
    railway: survey ? '#797c7e' : '#adb0af',
    regular: 'Roboto Regular',
    bold: 'Roboto Medium',
    italic: 'Roboto Italic',
    city_label: '#303439',
    country_label: '#41464a',
    state_label: '#73777a',
    subplace_label: '#737779',
    ocean_label: '#506d70',
    roads_label_major: '#515559',
    roads_label_minor: survey ? '#56595a' : '#777975',
    city_label_halo: land,
    subplace_label_halo: land,
    state_label_halo: land,
    roads_label_major_halo: land,
    roads_label_minor_halo: land
  }
}
