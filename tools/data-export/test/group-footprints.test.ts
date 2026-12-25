import assert from 'node:assert/strict'
import { test } from 'node:test'
import { footprintBounds, outlineZoomRange } from '../src/tile-bands.ts'
import { latestFootprints, groupFootprints } from '../src/group-footprints.ts'
import type { Polygon } from '../src/footprint-similarity.ts'

function sheet(id: string, west: number, area = 1e6, modified = 1) {
  const east = west + 1
  const coordinates: Polygon = [
    [
      [west, 0],
      [east, 0],
      [east, 1],
      [west, 1],
      [west, 0]
    ]
  ]
  return {
    type: 'Feature' as const,
    geometry: { type: 'Polygon' as const, coordinates },
    properties: {
      id: 'https://annotations.allmaps.org/maps/' + id,
      hasThumbnail: false,
      area,
      modified
    }
  }
}

test('catalog keeps the latest footprint once before grouping with its metadata', () => {
  const first = sheet('a', 0, 1e6, 2)
  const second = sheet('b', 0)
  Object.assign(first.properties, {
    year: 1884,
    organizationId: 'partner',
    hasAnalysisIssues: true
  })
  Object.assign(second.properties, {
    year: 1884,
    organizationId: 'partner',
    hasAnalysisIssues: true
  })
  const absent = { ...sheet('d', 0), geometry: null }
  const index = latestFootprints([
    first,
    second,
    sheet('a', 0),
    sheet('c', 0),
    absent
  ])
  assert.deepEqual(index, [
    ['a', first],
    ['b', second],
    ['c', sheet('c', 0)]
  ])
})

test('membership splits with zoom and follows each footprint’s range', () => {
  const features = [sheet('c', 0, 1e5), sheet('b', 0.005), sheet('a', 0)]
  const groups = [...groupFootprints(features)]
  assert.deepEqual(groups, [...groupFootprints(features.toReversed())])
  function at(zoom: number) {
    return groups
      .filter(
        ({ tippecanoe }) =>
          zoom >= tippecanoe.minzoom && zoom <= tippecanoe.maxzoom
      )
      .map(({ properties: { id, mapCount, otherMapIds } }) => [
        id.split('/').at(-1),
        mapCount,
        otherMapIds
      ])
  }
  assert.deepEqual(at(2), [])
  assert.deepEqual(at(8), [['a', 3, 'b,c']])
  assert.deepEqual(at(9), [
    ['a', 2, 'c'],
    ['b', 1, undefined]
  ])
  assert.deepEqual(at(10), [
    ['a', 2, 'c'],
    ['b', 1, undefined]
  ])
  assert.deepEqual(at(11), [])
})

test('coincident bounds still require 90% polygon overlap and matching hole boundaries', () => {
  const solid = sheet('a', 0, 1e13)
  const largeHole = sheet('b', 0, 1e13)
  const smallHole = sheet('c', 0, 1e13)
  largeHole.geometry.coordinates.push([
    [0.2, 0.2],
    [0.8, 0.2],
    [0.8, 0.8],
    [0.2, 0.8],
    [0.2, 0.2]
  ])
  smallHole.geometry.coordinates.push([
    [0.02, 0.45],
    [0.08, 0.45],
    [0.08, 0.55],
    [0.02, 0.55],
    [0.02, 0.45]
  ])
  const groups = [...groupFootprints([solid, largeHole, smallHole])]
  assert.equal(
    groups.find(
      (f) =>
        f.properties.id === solid.properties.id && f.tippecanoe.minzoom === 3
    )?.properties.otherMapIds,
    'c'
  )
  assert.equal(
    groups.filter(
      (f) => f.tippecanoe.maxzoom === 10 && f.properties.mapCount === 1
    ).length,
    3
  )
})

test('each map ID contributes once, using its latest geometry', () => {
  const newer = sheet('b', 0, 1e6, 2)
  const groups = [...groupFootprints([newer, sheet('b', 10), sheet('a', 0)])]
  assert.equal(groups.length, 1)
  assert.equal(groups[0].properties.otherMapIds, 'b')
  assert.equal(groups[0].properties.mapCount, 2)
  assert.deepEqual([...groupFootprints([])], [])
})

test('coincident outlines from different years remain individually filterable', () => {
  const sheets = [1850, 1900, undefined].map((year, i) => {
    const feature = sheet(String(i), 0)
    return { ...feature, properties: { ...feature.properties, year } }
  })
  const groups = [...groupFootprints(sheets)]
  assert.deepEqual(
    groups.map((group) => group.properties.year),
    [1850, 1900, undefined]
  )
  assert.ok(groups.every((group) => group.properties.mapCount === 1))
})

test('retains the compact Himachal Pradesh country-band sheet beyond zoom 7', () => {
  const himachal = sheet('himachal', 77.12, 10_653_361_788)
  himachal.geometry.coordinates = [
    [
      [77.12, 31.18],
      [78.11, 31.18],
      [78.11, 32.26],
      [77.12, 32.26],
      [77.12, 31.18]
    ]
  ]
  const wide = sheet('wide', 0, 900_000_000_000)
  wide.geometry.coordinates = [
    [
      [0, 0],
      [20, 0],
      [20, 1],
      [0, 1],
      [0, 0]
    ]
  ]
  const [compact, broad] = [...groupFootprints([himachal, wide])]
  assert.equal(compact.tippecanoe.layer, 'masks_country')
  assert.equal(compact.tippecanoe.maxzoom, 10)
  assert.equal(broad.tippecanoe.maxzoom, 6)
})

test('projected dimensions govern availability, including overzoomed bounds for tiny sheets', () => {
  const meterScale = outlineZoomRange(0.001, 0.0004)
  assert.deepEqual(meterScale, { minzoom: 13, maxzoom: 14 })
  assert.deepEqual(outlineZoomRange(0.001, 0.0004, 10), {
    minzoom: 10,
    maxzoom: 10
  })
  assert.deepEqual(outlineZoomRange(0.0004, 0.001), meterScale)
  const nearEquator = footprintBounds([
    [0, 0],
    [1, 1]
  ])
  const farNorth = footprintBounds([
    [0, 70],
    [1, 71]
  ])
  assert.ok(
    outlineZoomRange(farNorth.width, farNorth.height).minzoom <
      outlineZoomRange(nearEquator.width, nearEquator.height).minzoom
  )
})

test('every tile zoom range carries the full, unwrapped bounds of its representative', () => {
  const layers = [...groupFootprints([sheet('a', 179.5), sheet('b', 179.505)])]
  assert.ok(layers.length > 1)
  for (const { properties, geometry } of layers) {
    const { west, south, east, north } = footprintBounds(
      geometry!.coordinates[0]
    )
    assert.ok(east > 180)
    assert.deepEqual(
      [properties.west, properties.south, properties.east, properties.north],
      [west, south, east, north]
    )
  }
})

test('outlines only share a representative with the same filter values', () => {
  const sheets = [
    { hasAnalysisIssues: false, hasThumbnail: true, prominentColor: '#112233' },
    { hasAnalysisIssues: false, hasThumbnail: true, prominentColor: '#445566' },
    { hasAnalysisIssues: true, hasThumbnail: true },
    { hasAnalysisIssues: false, hasThumbnail: false },
    { hasThumbnail: true },
    { hasThumbnail: true, organizationId: 'partner' }
  ].map((metadata, i) => {
    const feature = sheet(String(i), 0)
    return { ...feature, properties: { ...feature.properties, ...metadata } }
  })
  const groups = [...groupFootprints(sheets)]
  assert.deepEqual(
    groups.map((group) => group.properties.mapCount),
    [3, 1, 1, 1]
  )
  assert.equal(groups[0].properties.otherMapIds, '1,3')
  assert.equal(groups[0].properties.prominentColor, '#112233')
})
