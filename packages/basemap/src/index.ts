import type { StyleSpecification } from 'maplibre-gl'
import { palettes } from './colors.js'
import { basemapLayers } from './layers.js'
import { overlayLayers } from './overlay.js'

export { overlayLayerId } from './overlay.js'
export { addRelief, addTerrain, removeTerrain } from './terrain.js'

/** A cartographic style for viewing, georeferencing or overlaying historical maps. */
export type BasemapStyle = 'light' | 'classic' | 'survey' | 'overlay'

/** Settings for generating a MapLibre style. */
export type BasemapOptions = {
  /** Choose Light (default), Classic, Survey or Overlay. */
  style?: BasemapStyle
  /** Preferred label language. Defaults to English. */
  lang?: string
  /** Include labels. Defaults to true. */
  labels?: boolean
  /** MapLibre glyph URL template. */
  glyphs?: string
  /** Base URL of the sprite sheet. */
  sprite?: string
  /** TileJSON URL for the Protomaps vector source. */
  tileJson?: string
}

/**
 * Generate a MapLibre style. Defaults to Allmaps Light in English.
 * @param options Style and source settings.
 * @returns A new style that can be customized independently.
 */
export function basemapStyle(options?: BasemapOptions): StyleSpecification
/**
 * Generate Allmaps Light with positional arguments.
 * @deprecated Pass an options object instead.
 * @param lang Preferred label language.
 * @param glyphs Glyph URL template.
 * @param sprite Sprite URL.
 * @param tileJson TileJSON URL.
 * @returns A new MapLibre style.
 */
export function basemapStyle(
  lang: string,
  glyphs?: string,
  sprite?: string,
  tileJson?: string
): StyleSpecification
/**
 * Generate a MapLibre style. Defaults to Allmaps Light in English.
 * @param options Style settings or the legacy language code.
 * @param glyphs Legacy glyph URL template.
 * @param sprite Legacy sprite URL.
 * @param tileJson Legacy TileJSON URL.
 * @returns A new style that can be customized independently.
 */
export function basemapStyle(
  options: BasemapOptions | string = {},
  glyphs?: string,
  sprite?: string,
  tileJson?: string
): StyleSpecification {
  const settings =
    typeof options === 'string'
      ? { lang: options, glyphs, sprite, tileJson }
      : options
  const { style = 'light', lang = 'en', labels = true } = settings
  const palette = palettes[style === 'overlay' ? 'light' : style]
  const layers = basemapLayers(palette, labels ? lang : '')
  return {
    version: 8,
    glyphs:
      settings.glyphs ||
      'https://fonts.allmaps.org/maplibre/{fontstack}/{range}.pbf',
    sprite:
      settings.sprite ||
      'https://protomaps.github.io/basemaps-assets/sprites/v4/light',
    sources: {
      protomaps: {
        type: 'vector',
        url:
          settings.tileJson ||
          'https://api.protomaps.com/tiles/v4.json?key=ca7652ec836f269a',
        attribution: '© <a href="https://openstreetmap.org">OpenStreetMap</a>'
      }
    },
    layers: style === 'overlay' ? overlayLayers(layers) : layers
  }
}
