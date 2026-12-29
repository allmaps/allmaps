import { describe, expect, test } from 'vitest'
import {
  affineTransformToMatrix4,
  identityAffineTransform
} from '@allmaps/stdlib'

import { Viewport } from '../src/viewport/Viewport.js'

import type { Rectangle } from '@allmaps/types'

const footprint: Rectangle = [
  [-1, -1],
  [1, -1],
  [3, 3],
  [-3, 3]
]

function pitchedViewport() {
  return new Viewport([600, 400], [0, 0], 1, {
    perspective: {
      projectedGeoRectangle: footprint,
      projectedGeoToWorld: [0.25, 0, 0, -0.25, 0.5, 0.5],
      // After normalization the camera maps (x, y) to
      // (2x / (3 + y), 2y / (3 + y)).
      worldToClip: [8, 0, 0, 0, 0, -8, 0, -4, 0, 0, 1, 0, -4, 4, 0, 5]
    }
  })
}

describe('Viewport ground projection', () => {
  test('retains the original affine path with no camera', () => {
    const viewport = new Viewport([800, 600], [1000, 300], 2, { rotation: 0.4 })
    expect(viewport.getRenderMatrix(identityAffineTransform)).toEqual(
      affineTransformToMatrix4(viewport.projectedGeoToClipAffineTransform)
    )
  })

  test('reprojects vertices uploaded in an earlier viewport', () => {
    const matrix = pitchedViewport().getRenderMatrix([2, 0, 0, 2, 1, -1])
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1]
    ]
    for (const [i, [x, y]] of footprint.entries()) {
      const u = (x - 1) / 2
      const v = (y + 1) / 2
      const w = matrix[3] * u + matrix[7] * v + matrix[15]
      expect((matrix[0] * u + matrix[4] * v + matrix[12]) / w).toBeCloseTo(
        corners[i][0]
      )
      expect((matrix[1] * u + matrix[5] * v + matrix[13]) / w).toBeCloseTo(
        corners[i][1]
      )
    }
  })

  test('selects tiles across the far edge and buffers on the ground', () => {
    const viewport = pitchedViewport()
    expect(viewport.getProjectedGeoBufferedRectangle()).toEqual(footprint)
    expect(viewport.getProjectedGeoBufferedRectangle(2)[2]).toEqual([6, 6])
    expect(viewport.projectedGeoRectangleBbox).toEqual([-3, -1, 3, 3])
  })
})
