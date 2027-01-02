import { WHITE, type Flavor } from '@protomaps/basemaps'

// Muted tints of the Allmaps UI palette in packages/tailwind/src/colors.ts.
// Blue for water, green for vegetation and warm yellow for land and buildings.
// Keep the colors static so MapLibre can use the style without the UI stylesheet.
const light = {
  style: 'light' as const,
  protomaps: {
    industrial: '#efefeb',
    pedestrian: '#f6f7f4',
    beach: '#eee9dc',
    city_label: '#303439',
    country_label: '#41464a',
    state_label: '#73777a',
    subplace_label: '#737779',
    ocean_label: '#506d70',
    roads_label_major: '#696f72',
    roads_label_minor: '#797d7c'
  },
  vegetation: {
    park: '#ecf0ee',
    lawn: '#e3e9e6',
    scrub: '#dce4e0',
    woods: '#d5ded9'
  },
  rail: { main: '#d9dcda', local: '#dadeda', dashes: '#f3f5f2' },
  borders: {
    country: '#898a94',
    region: '#9e9fa8',
    local: '#b2b5b4',
    halo: '#f9faf7'
  },
  buildingOutline: '#b4b8b4',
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
  classic: {
    style: 'classic' as const,
    protomaps: {
      pier: '#f6f1e4',
      industrial: '#eeeae1',
      school: '#f8eed8',
      hospital: '#f8e9e4',
      pedestrian: '#fffdf8',
      beach: '#f9e9c4',
      city_label: '#494842',
      country_label: '#625949',
      state_label: '#807461',
      subplace_label: '#797469',
      ocean_label: '#316d75',
      roads_label_major: '#645f56',
      roads_label_minor: '#787369'
    },
    land: '#faf6eb',
    water: '#90dce5',
    park: '#d1e9cc',
    wood: '#bddec0',
    vegetation: {
      park: '#d1e9cc',
      lawn: '#dcedd6',
      scrub: '#cbe2c1',
      woods: '#bddec0'
    },
    rail: { main: '#c8c1b4', local: '#d6d0c4', dashes: '#faf6eb' },
    borders: {
      country: '#ae976b',
      region: '#ae976b',
      local: '#cbbfa5',
      halo: '#faf6eb'
    },
    building: '#ede5d3',
    buildingOutline: '#bcb29f',
    landcover: {
      forest: '#bfdec2',
      grassland: '#dbebd2',
      scrub: '#d8e5c8',
      farmland: '#f1f0d7',
      urban_area: '#efe6d3',
      barren: '#f5ead1',
      glacier: '#ffffff'
    }
  },
  survey: {
    ...light,
    style: 'survey' as const,
    vegetation: {
      park: '#eaf5ef',
      lawn: '#dcefe5',
      scrub: '#d2e7dc',
      woods: '#c9ddd2'
    },
    rail: { main: '#a7afad', local: '#bcc4bf', dashes: '#f3f5f2' },
    protomaps: {
      ...light.protomaps,
      roads_label_major: '#4e595e',
      roads_label_minor: '#606b70'
    },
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
  const { land, park, wood, building, water } = palette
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
    school: land,
    hospital: land,
    buildings: building,
    boundaries: '#a9aaa9',
    railway: palette.rail.main,
    regular: 'Roboto Regular',
    bold: 'Roboto Medium',
    italic: 'Roboto Italic',
    city_label_halo: land,
    subplace_label_halo: land,
    state_label_halo: land,
    roads_label_major_halo: land,
    roads_label_minor_halo: land,
    ...palette.protomaps
  }
}
