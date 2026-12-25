import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { VectorTile } from '@mapbox/vector-tile'
import { fromVectorTileJs } from '@maplibre/vt-pbf'
import { PbfReader } from 'pbf'
import { fitHeatPointTile } from '../src/heat-point-tile.ts'

test('only an oversized heat tile coarsens, preserving isolated sheets, years and fade zooms', () => {
  const count = 600
  const extent = 4096
  const layer = {
    name: 'small_maps',
    version: 2,
    extent,
    length: count + 1,
    feature: (i: number) => {
      const isolated = i === count
      const x = isolated ? 3500 : 128 + ((i * 13) % 500)
      const y = isolated ? 3200 : 640 + ((i * 43) % 700)
      const dates = [
        { year: 1847, weight: 1 },
        { decade: 1840, y7: 2, y8: 1, weight: 3 },
        { weight: 1 }
      ]
      return {
        type: 1 as const,
        extent,
        id: undefined,
        properties: {
          hasThumbnail: isolated || i % 2 === 0,
          ...(isolated
            ? { prominentColor: '#abcdef', organizationId: 'partner' }
            : { hasAnalysisIssues: i % 4 < 2 }),
          width: 0.3,
          height: 0.2,
          ...(isolated ? { year: 1901, weight: 1 } : dates[i % 3]),
          shapeZoom: isolated ? 5 : 6
        },
        loadGeometry: () => [[{ x, y }]]
      }
    }
  }
  const original = gzipSync(fromVectorTileJs({ layers: { small_maps: layer } }))
  assert.equal(fitHeatPointTile(original), original)
  const budget = 550
  assert.ok(original.length > budget)
  const packed = fitHeatPointTile(original, budget)
  assert.ok(packed.length <= budget)
  const output = new VectorTile(new PbfReader(gunzipSync(packed))).layers
    .small_maps
  const points = Array.from({ length: output.length }, (_, i) =>
    output.feature(i)
  )
  const isolated = points.find((f) => f.properties.year === 1901)
  assert.equal(isolated?.properties.organizationId, 'partner')
  assert.equal(isolated?.properties.shapeZoom, 5)
  assert.equal(isolated?.properties.heatGrid, undefined)
  assert.equal(isolated?.properties.prominentColor, undefined)
  assert.equal(isolated?.properties.hasThumbnail, undefined)
  assert.equal(isolated?.properties.hasAnalysisIssues, undefined)
  const totals = new Map<string, number>()
  assert.equal(isolated?.loadGeometry()[0][0].x, 3500)
  const counts = new Map<number | undefined, number>()
  for (const { properties: p } of points.filter((f) => f !== isolated)) {
    assert.equal(p.shapeZoom, 6)
    if (Number(p.weight) > 3) {
      assert.ok(Number(p.heatGrid) > 0 && Number(p.heatGrid) < 64)
    }
    const key = String(p.hasAnalysisIssues)
    totals.set(key, (totals.get(key) ?? 0) + Number(p.weight))
    if (p.decade === undefined)
      counts.set(
        p.year as number | undefined,
        (counts.get(p.year as number | undefined) ?? 0) + Number(p.weight)
      )
    else
      for (let i = 0; i < 10; i++) {
        const weight = Number(p['y' + i] ?? 0)
        const year = Number(p.decade) + i
        if (weight) counts.set(year, (counts.get(year) ?? 0) + weight)
      }
  }
  assert.deepEqual(Object.fromEntries(totals), {
    true: 500,
    false: 500
  })
  assert.equal(counts.get(1847), 600)
  assert.equal(counts.get(1848), 200)
  assert.equal(counts.get(undefined), 200)
})
