import { translatePoint } from '@allmaps/stdlib'

import { BasePolynomialTransformation } from './BasePolynomialTransformation.js'

import type { AffineTransform, Point } from '@allmaps/types'

import type { Polynomial1Measures } from '../shared/types.js'

/**
 * 2D First-order Polynomial transformation
 *
 * This transformation is a composition of a translation, rotation, scaling and shearing.
 */
export class Polynomial1 extends BasePolynomialTransformation {
  measures?: Polynomial1Measures

  constructor(
    sourcePoints: Point[],
    destinationPoints: Point[],
    weightsArrays?: [number[], number[]]
  ) {
    super(sourcePoints, destinationPoints, 1)

    if (weightsArrays) {
      this.setWeightsArrays(weightsArrays)
    }
  }

  getTranslatedSourcePointCoefsArray(translatedSourcePoint: Point): number[] {
    return Polynomial1.getPolynomial1TranslatedSourcePointCoefsArray(
      translatedSourcePoint
    )
  }

  /**
   * Get 1x3 coefsArray, populating the Nx3 coefsArrayMatrix
   * 1 x0 y0
   * 1 x1 y1
   * 1 x2 y2
   * ...
   *
   * @param translatedSourcePoint
   */
  static getPolynomial1TranslatedSourcePointCoefsArray(
    translatedSourcePoint: Point
  ): number[] {
    return [1, translatedSourcePoint[0], translatedSourcePoint[1]]
  }

  getAffineTransform(): AffineTransform {
    const [wx, wy] = this.getWeightsArrays()
    const [sx, sy] = this.sourceMidPoint
    const [dx, dy] = this.destinationMidPoint
    const [a, b, c, d] = [wx[1], wy[1], wx[2], wy[2]]

    return [
      a,
      b,
      c,
      d,
      dx + wx[0] - a * sx - c * sy,
      dy + wy[0] - b * sx - d * sy
    ]
  }

  setWeightsArraysFromAffineTransform(affineTransform: AffineTransform): void {
    const [a, b, c, d, e, f] = affineTransform
    const [sx, sy] = this.sourceMidPoint
    const [dx, dy] = this.destinationMidPoint

    this.weightsArrays = [
      [e + a * sx + c * sy - dx, a, c],
      [f + b * sx + d * sy - dy, b, d]
    ]
    this.measures = undefined
  }

  getMeasures(): Polynomial1Measures {
    if (!this.measures) {
      const weightsArrays = this.getWeightsArrays()

      // From: https://stackoverflow.com/questions/12469770/get-skew-or-rotation-value-from-affine-transformation-matrix

      const affineTransform = this.getAffineTransform()
      const translation = [affineTransform[4], affineTransform[5]] as Point

      const a = weightsArrays[0][1]
      const b = weightsArrays[1][1]
      const c = weightsArrays[0][2]
      const d = weightsArrays[1][2]
      const delta = a * d - b * c

      // Apply the QR-like decomposition.
      let rotation, scales, shears
      if (a != 0 || b != 0) {
        const r = Math.sqrt(a * a + b * b)
        rotation = b > 0 ? Math.acos(a / r) : -Math.acos(a / r)
        scales = [r, delta / r] as Point
        shears = [Math.atan((a * c + b * d) / (r * r)), 0] as Point
      } else if (c != 0 || d != 0) {
        const s = Math.sqrt(c * c + d * d)
        rotation = Math.PI / 2 - (d > 0 ? Math.acos(-c / s) : -Math.acos(c / s))
        scales = [delta / s, s] as Point
        shears = [0, Math.atan((a * c + b * d) / (s * s))] as Point
      } else {
        // a = b = c = d = 0
        throw new Error("Can't compute measures")
      }

      this.measures = { translation, rotation, scales, shears }
    }

    return this.measures
  }

  evaluateTransformation(sourceNewPoint: Point): Point {
    const translatedSourceNewPoint = translatePoint(
      sourceNewPoint,
      this.sourceMidPoint,
      'subtract'
    )

    const weightsArrays = this.getWeightsArrays()

    const translatedDestinationNewPoint: Point = [0, 0]
    for (let i = 0; i < 2; i++) {
      translatedDestinationNewPoint[i] +=
        weightsArrays[i][0] +
        weightsArrays[i][1] * translatedSourceNewPoint[0] +
        weightsArrays[i][2] * translatedSourceNewPoint[1]
    }

    return translatePoint(
      translatedDestinationNewPoint,
      this.destinationMidPoint
    )
  }

  evaluatePartialDerivativeX(_sourceNewPoint: Point): Point {
    const weightsArrays = this.getWeightsArrays()

    const newDestinationPointPartDerX: Point = [0, 0]
    for (let i = 0; i < 2; i++) {
      newDestinationPointPartDerX[i] += weightsArrays[i][1]
    }

    return newDestinationPointPartDerX
  }

  evaluatePartialDerivativeY(_sourceNewPoint: Point): Point {
    const weightsArrays = this.getWeightsArrays()

    const newDestinationPointPartDerY: Point = [0, 0]
    for (let i = 0; i < 2; i++) {
      newDestinationPointPartDerY[i] += weightsArrays[i][2]
    }

    return newDestinationPointPartDerY
  }

  getInverseTransformation(): Polynomial1 {
    return new Polynomial1(
      this.destinationPoints,
      this.sourcePoints,
      Polynomial1.invertWeightsArrays(this.getWeightsArrays())
    )
  }

  static invertWeightsArrays(w: [number[], number[]]): [number[], number[]] {
    const denominator = w[0][1] * w[1][2] - w[1][1] * w[0][2]
    return [
      [
        (-w[0][0] * w[1][2] + w[1][0] * w[0][2]) / denominator,
        w[1][2] / denominator,
        -w[0][2] / denominator
      ],
      [
        (w[0][0] * w[1][1] - w[1][0] * w[0][1]) / denominator,
        -w[1][1] / denominator,
        w[0][1] / denominator
      ]
    ]
  }
}
