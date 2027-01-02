import { assert, describe, expect, it } from 'vitest'
import {
  createExpression,
  validateStyleMin
} from '@maplibre/maplibre-gl-style-spec'
import { addRelief, basemapStyle, overlayLayerId } from '../src/index.js'

const styles = ['light', 'classic', 'survey', 'overlay'] as const

describe.each(styles)('%s', (style) => {
  it('generates a valid localized style with optional relief', () => {
    const map = basemapStyle({ style, lang: 'nl' })
    expect(validateStyleMin(map)).toEqual([])
    const locality = map.layers.find((layer) => layer.id === 'places_locality')
    expect(JSON.stringify(locality)).toContain('name:nl')
    addRelief(map)
    addRelief(map)
    expect(validateStyleMin(map)).toEqual([])
    const ids = map.layers.map((layer) => layer.id)
    expect(ids.indexOf('mapterhorn-relief')).toBeGreaterThan(0)
    expect(ids.indexOf('mapterhorn-relief')).toBeLessThan(
      ids.indexOf(style === 'overlay' ? overlayLayerId : 'water')
    )
    expect(basemapStyle({ style }).sources).not.toHaveProperty('mapterhorn')
  })

  it('distinguishes major road widths at regional zooms', () => {
    const { layers } = basemapStyle({ style })
    const road = layers.find((layer) => layer.id === 'roads_major')
    const edge = layers.find((layer) => layer.id === 'roads_major_edge')
    assert(road?.type === 'line' && edge?.type === 'line')
    expect(edge.paint?.['line-gap-width']).toEqual(road.paint?.['line-width'])
    for (const layer of [road, edge]) {
      const width = createExpression(layer.paint?.['line-width'], 'line-width')
      assert(width.result === 'success')
      const widths = (zoom: number) =>
        ['trunk', 'primary', 'secondary', 'tertiary'].map((kind) =>
          width.value.evaluate(
            { zoom },
            { type: 2, properties: { kind_detail: kind } }
          )
        )
      const [trunk, primary, secondary, tertiary] = widths(9.5)
      expect(trunk).toBeGreaterThan(primary)
      expect(primary).toBeGreaterThan(secondary)
      expect(secondary).toBeGreaterThan(tertiary)
      expect(tertiary).toBeGreaterThan(0)
      expect(new Set(widths(12)).size).toBe(1)
    }
  })

  it('can omit labels without losing geography', () => {
    const { layers } = basemapStyle({ style, labels: false })
    expect(layers).toEqual(
      basemapStyle({ style }).layers.filter((layer) => layer.type !== 'symbol')
    )
  })
})

it('defaults to Light and accepts the legacy language and asset arguments', () => {
  expect(basemapStyle()).toEqual(basemapStyle({ style: 'light', lang: 'en' }))
  const glyphs = 'https://example.org/{fontstack}/{range}.pbf'
  const sprite = 'https://example.org/sprite'
  const tileJson = 'https://example.org/tiles.json'
  const style = basemapStyle({ lang: 'fr', glyphs, sprite, tileJson })
  expect(style).toMatchObject({
    glyphs,
    sprite,
    sources: { protomaps: { url: tileJson } }
  })
  expect(basemapStyle('fr', glyphs, sprite, tileJson)).toEqual(style)
})

it('pairs turquoise water with cream land in Classic', () => {
  const { layers } = basemapStyle({ style: 'classic' })
  expect(layers.find((layer) => layer.id === 'earth')?.paint).toMatchObject({
    'fill-color': '#faf6eb'
  })
  expect(layers.find((layer) => layer.id === 'water')?.paint).toMatchObject({
    'fill-color': '#90dce5'
  })
})

it('adds building outlines, canals and landmarks in Survey', () => {
  const ids = basemapStyle({ style: 'survey' }).layers.map((layer) => layer.id)
  expect(ids).toEqual(
    expect.arrayContaining([
      'building_outlines',
      'canals',
      'landmarks',
      'address_label'
    ])
  )
  expect(ids.indexOf('canals')).toBeLessThan(ids.indexOf('water'))
  expect(ids.indexOf('building_outlines')).toBeGreaterThan(
    ids.indexOf('buildings')
  )
})

it('places Overlay features above white paper and shares Light’s roads in order', () => {
  const { layers } = basemapStyle({ style: 'overlay' })
  expect(layers[0]).toMatchObject({
    type: 'background',
    paint: { 'background-color': '#ffffff' }
  })
  expect(layers[1].id).toBe(overlayLayerId)
  const streets = layers.filter(
    (layer) => layer.type === 'line' && layer['source-layer'] === 'roads'
  )
  const expected = basemapStyle().layers.filter(
    (layer) =>
      layer.type === 'line' &&
      layer['source-layer'] === 'roads' &&
      !/rail|runway|taxiway|pier/.test(layer.id)
  )
  expect(streets.length).toBeGreaterThan(0)
  expect(streets).toEqual(expected)
  expect(layers.some((layer) => layer.id === 'water')).toBe(false)
})
