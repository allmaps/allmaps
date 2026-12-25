import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHeatIndex, interiorLongitude } from '../src/heat-points.ts'

test('heat point falls inside a concave footprint and outside holes', () => {
  const ring = [
    [0, 0],
    [6, 0],
    [6, 6],
    [4, 6],
    [4, 2],
    [2, 2],
    [2, 6],
    [0, 6],
    [0, 0]
  ]
  const hole = [
    [0.5, 3],
    [1.5, 3],
    [1.5, 5],
    [0.5, 5],
    [0.5, 3]
  ]
  assert.equal(interiorLongitude([ring, hole], 4), 5)
})

test('coarse heat cells preserve weight and separate different sheet sizes', () => {
  const index = createHeatIndex()
  const point = {
    longitude: -80,
    latitude: 40.44,
    width: 0.1,
    height: 0.1
  }
  const sheet = JSON.parse([...index.add(point)][0])
  assert.equal(sheet.tippecanoe.minzoom, 8)
  Array.from(index.add(point))
  Array.from(index.add({ ...point, width: 3 }))
  const coarse = Array.from(index.aggregates(), (line) => JSON.parse(line))
  for (const { properties } of coarse) {
    assert.equal(properties.heatGrid, properties.weight > 1 ? 64 : undefined)
  }
  for (let zoom = 0; zoom < 8; zoom++) {
    assert.deepEqual(
      coarse
        .filter((f) => f.tippecanoe.minzoom === zoom)
        .map((f) => f.properties.weight)
        .sort(),
      [1, 2]
    )
  }
})

test('a narrow sheet retains its center for the fallback and its polygon with the original hole', () => {
  const index = createHeatIndex()
  const rings = [
    [
      [0, 0],
      [1, 0],
      [1, 0.1],
      [0, 0.1],
      [0, 0]
    ],
    [
      [0.1, 0.02],
      [0.1, 0.05],
      [0.2, 0.05],
      [0.2, 0.02],
      [0.1, 0.02]
    ]
  ]
  const features = [
    ...index.add(
      {
        longitude: 0.5,
        latitude: 0.05,
        width: 0.6,
        height: 0.06
      },
      rings
    ),
    ...index.aggregates()
  ].map((line) => JSON.parse(line))
  const mask = features.find((f) => f.geometry.type === 'Polygon')
  assert.deepEqual(mask.geometry.coordinates, rings)
  assert.equal(mask.properties.shapeZoom, 5)
  for (let zoom = 0; zoom <= 10; zoom++) {
    const active = features.filter(
      (f) => f.tippecanoe.minzoom <= zoom && zoom <= f.tippecanoe.maxzoom
    )
    assert.equal(
      active.filter((f) => f.geometry.type === 'Point').length,
      Number(zoom <= 8)
    )
    assert.equal(active.includes(mask), zoom >= 4)
  }
})

test('retain both representations when the handoff occurs during overzoom', () => {
  const index = createHeatIndex()
  const [point, mask] = [
    ...index.add(
      {
        longitude: 0,
        latitude: 0,
        width: 0.003,
        height: 0.002
      },
      [
        [
          [0, 0],
          [0.002, 0],
          [0, 0.001],
          [0, 0]
        ]
      ]
    )
  ].map((line) => JSON.parse(line))
  assert.equal(point.tippecanoe.maxzoom, 10)
  assert.equal(mask.tippecanoe.minzoom, 10)
  assert.equal(mask.properties.shapeZoom, 13)
  assert.equal(point.properties.shapeZoom, mask.properties.shapeZoom)
})

test('year filtering can separate both individual sheets and aggregate heat', () => {
  const index = createHeatIndex()
  const point = {
    longitude: 0,
    latitude: 0,
    width: 0.1,
    height: 0.1
  }
  const rings = [
    [
      [0, 0],
      [1, 0],
      [0, 1],
      [0, 0]
    ]
  ]
  for (const year of [1850, 1850, 1857, 1900, undefined]) {
    for (const line of index.add({ ...point, year }, rings))
      assert.equal(JSON.parse(line).properties.year, year)
  }
  const cells = [...index.aggregates()].map((line) => JSON.parse(line))
  assert.deepEqual(
    cells
      .filter((cell) => cell.tippecanoe.minzoom === 0)
      .map(({ properties }) => [
        properties.year,
        properties.decade,
        properties.y0,
        properties.y7,
        properties.weight
      ]),
    [
      [undefined, 1850, 2, 1, 3],
      [1900, undefined, undefined, undefined, 1],
      [undefined, undefined, undefined, undefined, 1]
    ]
  )
})

test('heat cells keep issue and partner filters separate and omit preview metadata', () => {
  const index = createHeatIndex()
  const point = {
    longitude: 0,
    latitude: 0,
    width: 0.1,
    height: 0.1,
    year: 1850,
    hasThumbnail: true,
    prominentColor: '#010203'
  }
  for (const flags of [
    { hasAnalysisIssues: true },
    { hasAnalysisIssues: false },
    {},
    { hasAnalysisIssues: true, hasThumbnail: false, prominentColor: undefined },
    { hasAnalysisIssues: false, prominentColor: '#aabbcc' },
    { hasAnalysisIssues: false, organizationId: 'partner' }
  ]) {
    Array.from(index.add({ ...point, ...flags }))
  }
  const cells = [...index.aggregates()].map((line) => JSON.parse(line))
  assert.deepEqual(
    cells
      .filter((cell) => cell.tippecanoe.minzoom === 0)
      .map(({ properties: p }) => [
        p.hasAnalysisIssues,
        p.hasThumbnail,
        p.weight,
        p.prominentColor
      ]),
    [
      [true, undefined, 2, undefined],
      [false, undefined, 2, undefined],
      [undefined, undefined, 1, undefined],
      [false, undefined, 1, undefined]
    ]
  )
  assert.ok(cells.some((cell) => cell.properties.organizationId === 'partner'))
})
