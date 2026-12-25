import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ApiMap } from '@allmaps/api-shared/types'
import { encodeResourceMask } from '../src/resource-mask.ts'
import { tileMetadata } from '../src/tile-metadata.ts'

test('analysis, thumbnail availability and the leading masked color are independent', () => {
  const map = {
    _allmaps: {
      analysis: { warnings: [], errors: [] },
      image: { thumbnail: [] },
      prominentColors: [
        { rgb: [0, 10, 255], share: 0.5 },
        { rgb: [99, 99, 99], share: 0.2 }
      ]
    }
  } as unknown as ApiMap
  assert.deepEqual(tileMetadata(map), {
    hasAnalysisIssues: false,
    hasThumbnail: false,
    prominentColor: '#000aff'
  })
  map._allmaps!.analysis = { warnings: [], errors: ['test'] }
  map._allmaps!.prominentColors = []
  assert.equal(tileMetadata(map).hasAnalysisIssues, true)
  assert.equal(tileMetadata(map).prominentColor, undefined)
  assert.equal(tileMetadata({} as ApiMap).hasThumbnail, false)
})

test('encode a mask as a pair of clamped bytes per vertex, without padding', () => {
  const map = {
    resource: { width: 5000, height: 2500 },
    resourceMask: [
      [1000, 500],
      [4000, 500],
      [4000, 2000],
      [1000, 2000]
    ]
  } as ApiMap
  assert.equal(encodeResourceMask(map), 'MzPMM8zMM8w')
  map.resourceMask = [
    [-1, 0],
    [5001, 0],
    [5000, 2500],
    [0, 2500]
  ]
  assert.equal(encodeResourceMask(map), 'AAD_AP__AP8')
  map.resource.width = 0
  assert.equal(encodeResourceMask(map), undefined)
})
