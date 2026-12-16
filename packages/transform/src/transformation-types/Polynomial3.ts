import { translatePoint } from '@allmaps/stdlib'

import { BasePolynomialTransformation } from './BasePolynomialTransformation.js'

import type { Point } from '@allmaps/types'

/**
 * 2D Third-order Polynomial transformation
 */
export class Polynomial3 extends BasePolynomialTransformation {
  constructor(sourcePoints: Point[], destinationPoints: Point[]) {
    super(sourcePoints, destinationPoints, 3)
  }

  getTranslatedSourcePointCoefsArray(translatedSourcePoint: Point): number[] {
    return Polynomial3.getPolynomial3TranslatedSourcePointCoefsArray(
      translatedSourcePoint
    )
  }

  /**
   * Get 1x3 coefsArray, populating the Nx3 coefsArrayMatrix
   * 1 x0 y0 x0^2 y0^2 x0*y0 x0^3 y0^3 x0^2*y0 x0*y0^2
   * ...
   *
   * @param translatedSourcePoint
   */
  static getPolynomial3TranslatedSourcePointCoefsArray(
    translatedSourcePoint: Point
  ): number[] {
    return [
      1,
      translatedSourcePoint[0],
      translatedSourcePoint[1],
      translatedSourcePoint[0] ** 2,
      translatedSourcePoint[1] ** 2,
      translatedSourcePoint[0] * translatedSourcePoint[1],
      translatedSourcePoint[0] ** 3,
      translatedSourcePoint[1] ** 3,
      translatedSourcePoint[0] ** 2 * translatedSourcePoint[1],
      translatedSourcePoint[0] * translatedSourcePoint[1] ** 2
    ]
  }

  // Evaluate the transformation function at a new point
  evaluateTransformation(sourceNewPoint: Point): Point {
    const translatedSourceNewPoint = translatePoint(
      sourceNewPoint,
      this.sourceMidPoint,
      'subtract'
    )

    const weightsArrays = this.getWeightsArrays()

    // Apply the helmert coefficients to the input point
    const translatedDestinationNewPoint: Point = [0, 0]
    for (let i = 0; i < 2; i++) {
      translatedDestinationNewPoint[i] +=
        weightsArrays[i][0] +
        weightsArrays[i][1] * translatedSourceNewPoint[0] +
        weightsArrays[i][2] * translatedSourceNewPoint[1] +
        weightsArrays[i][3] * translatedSourceNewPoint[0] ** 2 +
        weightsArrays[i][4] * translatedSourceNewPoint[1] ** 2 +
        weightsArrays[i][5] *
          translatedSourceNewPoint[0] *
          translatedSourceNewPoint[1] +
        weightsArrays[i][6] * translatedSourceNewPoint[0] ** 3 +
        weightsArrays[i][7] * translatedSourceNewPoint[1] ** 3 +
        weightsArrays[i][8] *
          translatedSourceNewPoint[0] ** 2 *
          translatedSourceNewPoint[1] +
        weightsArrays[i][9] *
          translatedSourceNewPoint[0] *
          translatedSourceNewPoint[1] ** 2
    }

    return translatePoint(
      translatedDestinationNewPoint,
      this.destinationMidPoint
    )
  }

  // Evaluate the transformation function's partial derivative to x at a new point
  evaluatePartialDerivativeX(sourceNewPoint: Point): Point {
    const translatedSourceNewPoint = translatePoint(
      sourceNewPoint,
      this.sourceMidPoint,
      'subtract'
    )

    const weightsArrays = this.getWeightsArrays()

    // Apply the helmert coefficients to the input point
    const newDestinationPointPartDerX: Point = [0, 0]
    for (let i = 0; i < 2; i++) {
      newDestinationPointPartDerX[i] +=
        weightsArrays[i][1] +
        2 * weightsArrays[i][3] * translatedSourceNewPoint[0] +
        weightsArrays[i][5] * translatedSourceNewPoint[1] +
        3 * weightsArrays[i][6] * translatedSourceNewPoint[0] ** 2 +
        2 *
          weightsArrays[i][8] *
          translatedSourceNewPoint[0] *
          translatedSourceNewPoint[1] +
        weightsArrays[i][9] * translatedSourceNewPoint[1] ** 2
    }

    return newDestinationPointPartDerX
  }

  // Evaluate the transformation function's partial derivative to x at a new point
  evaluatePartialDerivativeY(sourceNewPoint: Point): Point {
    const translatedSourceNewPoint = translatePoint(
      sourceNewPoint,
      this.sourceMidPoint,
      'subtract'
    )

    const weightsArrays = this.getWeightsArrays()

    // Apply the helmert coefficients to the input point
    const newDestinationPointPartDerY: Point = [0, 0]
    for (let i = 0; i < 2; i++) {
      newDestinationPointPartDerY[i] +=
        weightsArrays[i][2] +
        2 * weightsArrays[i][4] * translatedSourceNewPoint[1] +
        weightsArrays[i][5] * translatedSourceNewPoint[0] +
        3 * weightsArrays[i][7] * translatedSourceNewPoint[1] ** 2 +
        weightsArrays[i][8] * translatedSourceNewPoint[0] ** 2 +
        2 *
          weightsArrays[i][9] *
          translatedSourceNewPoint[0] *
          translatedSourceNewPoint[1]
    }

    return newDestinationPointPartDerY
  }
}
