import { describe, expect, test } from 'vitest'

import {
  AffineMls,
  GcpTransformer,
  GeneralGcpTransformer,
  InsufficientControlPointsError,
  transformationTypeToTypeAndOrder,
  typeAndOrderToTransformationType
} from '../src/index.js'
import { generalGcps3Polynomial } from './input/gcps.js'

import type { Point } from '@allmaps/types'

const controls: Point[] = [
  [0, 0],
  [10, 0],
  [0, 10],
  [10, 10],
  [5, 5]
]
const targets: Point[] = [...controls.slice(0, 4), [6, 7]]

function closeTo(point: Point, expected: Point, digits = 8) {
  expect(point[0]).toBeCloseTo(expected[0], digits)
  expect(point[1]).toBeCloseTo(expected[1], digits)
}

describe('Affine moving least squares', () => {
  test('reproduces an affine map in both directions with three controls', () => {
    const transformer = new GeneralGcpTransformer(
      generalGcps3Polynomial,
      'affineMls'
    )
    closeTo(transformer.transformForward([2, 3]), [13, 32])
    closeTo(transformer.transformBackward([13, 32]), [2, 3])
    const fit = transformer.getForwardTransformation()
    closeTo(fit.evaluatePartialDerivativeX([0, 0]), [5, 10])
    closeTo(fit.evaluatePartialDerivativeY([0.5, 0.2]), [1, 4])
  })

  test('interpolates a displaced control without moving the other anchors', () => {
    const fit = new AffineMls(controls, targets)
    expect(fit.getDestinationTransformedSourcePoints()).toEqual(targets)
    expect(fit.getDestinationRmse()).toEqual(0)
    const near = fit.evaluateTransformation([5, 4])
    const far = fit.evaluateTransformation([1, 1])
    expect(near[1] - 4).toBeGreaterThan(1.5)
    expect(Math.abs(far[1] - 1)).toBeLessThan(0.25)
    closeTo(fit.evaluateTransformation([5 + 1e-8, 5]), [6, 7], 6)
  })

  const isolated: Point[] = [
    [0, 0],
    [1e-6, 0],
    [0, 1e-6],
    [10, 10]
  ]

  test('interpolates isolated controls even when the local fit is ill-conditioned', () => {
    const fit = new AffineMls(isolated, isolated)
    expect(fit.evaluateTransformation([10, 10])).toEqual([10, 10])
    expect(fit.getDestinationTransformedSourcePoints()).toEqual(isolated)
    expect(fit.getDestinationRmse()).toBe(0)
  })

  test('evaluates the fit and its derivatives up to an isolated control', () => {
    const fit = new AffineMls(isolated, isolated)
    const points: Point[] = [
      [5, 5],
      [5, 4],
      [10, 10]
    ]
    for (const point of points) {
      closeTo(fit.evaluateTransformation(point), point)
      closeTo(fit.evaluatePartialDerivativeX(point), [1, 0])
      closeTo(fit.evaluatePartialDerivativeY(point), [0, 1])
    }
  })

  test('reproduces shear between a cluster and an isolated control', () => {
    const fit = new AffineMls(
      isolated,
      isolated.map(([x, y]) => [2 * x - y, x + y])
    )
    closeTo(fit.evaluateTransformation([5, 4]), [6, 9])
    closeTo(fit.evaluatePartialDerivativeX([10, 10]), [2, 1])
    closeTo(fit.evaluatePartialDerivativeY([5, 4]), [-1, 1])
  })

  test('computes distortion at an isolated control', () => {
    const transformer = new GeneralGcpTransformer(
      isolated.map((point) => ({ source: point, destination: point })),
      'affineMls'
    )
    const distortion = transformer.transformForward(
      [10, 10],
      { distortionMeasures: ['log2sigma'], referenceScale: 1 },
      (gcp) => gcp.distortions?.get('log2sigma')
    )
    expect(distortion).toBeCloseTo(0, 8)
  })

  test('rejects collinear controls even when their midpoint is a control', () => {
    const points: Point[] = [
      [0, 0],
      [1, 1],
      [2, 2]
    ]
    expect(() => new AffineMls(points, points)).toThrow(/non-collinear/)
    const vertical: Point[] = points.map(([, y]) => [1, y])
    expect(() => new AffineMls(vertical, points)).toThrow(/non-collinear/)
  })

  test('keeps derivatives continuous close to a control', () => {
    const fit = new AffineMls(controls, [
      [0.1, 0.2],
      [11.3, 0.4],
      [0.5, 12.6],
      [13.7, 14.8],
      [6.9, 7.1]
    ])
    const h = 1.03e-14
    for (const [x, y] of controls) {
      const nearby: Point = [x + h, y - h]
      closeTo(
        fit.evaluatePartialDerivativeX(nearby),
        fit.evaluatePartialDerivativeX([x, y])
      )
      closeTo(
        fit.evaluatePartialDerivativeY(nearby),
        fit.evaluatePartialDerivativeY([x, y])
      )
    }
  })

  test('agrees with central differences both on and between controls', () => {
    const fit = new AffineMls(controls, targets)
    const points: Point[] = [
      [5, 5],
      [0, 0],
      [3, 4],
      [9, 12]
    ]
    const h = 1e-5
    for (const p of points) {
      for (const axis of [0, 1]) {
        const plus: Point = [...p]
        const minus: Point = [...p]
        plus[axis] += h
        minus[axis] -= h
        const q = fit.evaluateTransformation(plus)
        const r = fit.evaluateTransformation(minus)
        closeTo(
          axis === 0
            ? fit.evaluatePartialDerivativeX(p)
            : fit.evaluatePartialDerivativeY(p),
          [(q[0] - r[0]) / (2 * h), (q[1] - r[1]) / (2 * h)],
          6
        )
      }
    }
  })

  test('preserves offsets at projected coordinate magnitudes', () => {
    const translated = (points: Point[]) =>
      points.map(([x, y]): Point => [x - 7910800, y + 5215800])
    const fit = new AffineMls(translated(controls), translated(targets))
    const local = new AffineMls(controls, targets)
    closeTo(
      fit.evaluateTransformation([-7910797, 5215804]),
      translated([local.evaluateTransformation([3, 4])])[0]
    )
  })

  test('supports the public GCP transformer and type conversion', () => {
    const gcps = controls.map((resource, i) => ({ resource, geo: targets[i] }))
    const transformer = new GcpTransformer(gcps, 'affineMls')
    closeTo(transformer.transformToGeo([5, 5]), [6, 7])
    closeTo(transformer.transformToResource([6, 7]), [5, 5])
    expect(
      typeAndOrderToTransformationType(
        transformationTypeToTypeAndOrder('affineMls')
      )
    ).toBe('affineMls')
  })

  test('reports insufficient, duplicate or nearly collinear controls', () => {
    expect(
      () => new AffineMls(controls.slice(0, 2), targets.slice(0, 2))
    ).toThrow(InsufficientControlPointsError)
    expect(
      () => new AffineMls([...controls, controls[0]], [...targets, targets[1]])
    ).toThrow(/distinct/)
    expect(
      () =>
        new AffineMls(
          [
            [1, 1],
            [2, 2],
            [3, 3 + 1e-10]
          ],
          controls.slice(0, 3)
        )
    ).toThrow(/non-collinear/)
    expect(() => new AffineMls(controls, targets.slice(0, 3))).toThrow(
      /one destination/
    )
  })

  test('does not present local weights as a supported WASM transform', () => {
    expect(() =>
      new AffineMls(controls, targets).getTransformationDataAsFloat64Array()
    ).toThrow(/WASM/)
  })
})
