import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gzipSync, gunzipSync } from 'node:zlib'
import { VectorTile } from '@mapbox/vector-tile'
import { fromVectorTileJs } from '@maplibre/vt-pbf'
import { PbfReader } from 'pbf'
import { markHeatShapes, mergeTile } from '../src/merge-heat-masks.ts'

function tile(
  name: string,
  ids: string[],
  extent: number,
  otherMapIds?: string,
  dimensions?: (id: string) => { width: number; height: number; x: number }
) {
  return gzipSync(
    fromVectorTileJs({
      layers: {
        [name]: {
          name,
          extent,
          version: 2,
          length: ids.length,
          feature: (i) => ({
            properties: {
              id: ids[i],
              ...(dimensions && {
                width: dimensions(ids[i]).width,
                height: dimensions(ids[i]).height
              }),
              year: 1847,
              hasAnalysisIssues: false,
              hasThumbnail: true,
              prominentColor: '#00ff88',
              organizationId: 'partner',
              ...(otherMapIds && {
                otherMapIds,
                mapCount: 1 + otherMapIds.split(',').length
              })
            },
            extent,
            type: 3,
            id: undefined,
            loadGeometry: () => [
              [
                { x: 0, y: 0 },
                { x: 12, y: 0 },
                { x: 12, y: 12 },
                { x: 0, y: 0 }
              ].map(({ x, y }) => ({ x: x + (dimensions?.(ids[i]).x ?? 0), y }))
            ]
          })
        }
      }
    })
  )
}

test('coverage uses the detailed ring once per group and retains an unmatched fallback', () => {
  const id = 'https://annotations.allmaps.org/maps/a'
  const detail = tile('masks_region', [id], 4096, 'b')
  const fallback = tile('small_map_masks', [id, 'b', 'c'], 1024)
  const dimensions = new Map([
    [id, { width: 0.73, height: 0.46, shapeZoom: 5 }]
  ])
  for (const index of [fallback, null]) {
    const covered = new Set<string>()
    const merged = mergeTile(index, detail, 5, dimensions, covered)
    assert.deepEqual(covered, new Set(index ? [id, 'b', 'c'] : [id, 'b']))
    assert.ok(merged)
    const masks = new VectorTile(new PbfReader(gunzipSync(merged))).layers
      .small_map_masks
    const original = new VectorTile(
      new PbfReader(gunzipSync(detail))
    ).layers.masks_region.feature(0)
    assert.equal(masks.length, index ? 2 : 1)
    assert.equal(masks.feature(0).properties.id, id)
    assert.equal(masks.feature(0).properties.organizationId, 'partner')
    assert.equal(masks.feature(0).properties.year, 1847)
    assert.equal(masks.feature(0).properties.hasAnalysisIssues, false)
    assert.equal(masks.feature(0).properties.weight, 2)
    assert.equal(masks.feature(0).properties.hasThumbnail, undefined)
    assert.equal(masks.feature(0).properties.prominentColor, undefined)
    assert.deepEqual(masks.feature(0).loadGeometry(), original.loadGeometry())
    if (index) {
      assert.equal(masks.feature(1).properties.id, 'c')
      assert.equal(masks.feature(1).loadGeometry()[0][1].x, 48)
    }
  }
  assert.equal(mergeTile(fallback, null, 5, dimensions), fallback)
})

test('only points with matching masks participate in the coverage fade', () => {
  const ids = ['a', 'b', 'c']
  const small_maps = {
    name: 'small_maps',
    version: 2,
    extent: 4096,
    length: ids.length,
    feature: (i: number) => ({
      type: 1 as const,
      id: undefined,
      extent: 4096,
      properties: {
        id: 'https://annotations.allmaps.org/maps/' + ids[i],
        width: 2.1,
        height: 1.4,
        weight: 1
      },
      loadGeometry: () => [[{ x: 10 + i, y: 20 }]]
    })
  }
  const bytes = gzipSync(fromVectorTileJs({ layers: { small_maps } }))
  function shapes(z: number) {
    const marked = markHeatShapes(
      bytes,
      new Set(['https://annotations.allmaps.org/maps/a', 'b']),
      z
    )
    assert.ok(marked)
    const layer = new VectorTile(new PbfReader(gunzipSync(marked))).layers
      .small_maps
    return Array.from(
      { length: layer.length },
      (_, i) => layer.feature(i).properties.heatShape
    )
  }
  assert.deepEqual(shapes(1), ['mask', 'mask', undefined])
  assert.deepEqual(shapes(2), ['mask', 'mask', undefined])
  assert.deepEqual(shapes(3), [undefined])
  assert.deepEqual(shapes(4), [undefined])
})

test('retain isolated footprints before overlapping or oversized fallbacks', () => {
  const crowded = Array.from({ length: 68 }, (_, i) => String(i))
  const ids = [...crowded, 'isolated', 'oversized']
  const fallback = tile('small_map_masks', ids, 4096, undefined, (id) => ({
    width: id === 'oversized' ? 21 : id === 'isolated' ? 7 : 10,
    height: 6,
    x: id === 'isolated' ? 2048 : 0
  }))
  const covered = new Set<string>()
  const merged = mergeTile(fallback, null, 3, new Map(), covered)
  assert.ok(merged)
  const masks = new VectorTile(new PbfReader(gunzipSync(merged))).layers
    .small_map_masks
  assert.equal(masks.length, 64)
  assert.equal(covered.size, masks.length)
  assert.ok(covered.has('isolated'))
  assert.ok(!covered.has('oversized'))
})
