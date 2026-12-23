import { translatePoint } from '@allmaps/stdlib'

import { BasePolynomialTransformation } from './BasePolynomialTransformation.js'

import type { Point } from '@allmaps/types'

/**
 * 2D Second-order Polynomial transformation
 */
export class Polynomial2 extends BasePolynomialTransformation {
  constructor(sourcePoints: Point[], destinationPoints: Point[]) {
    super(sourcePoints, destinationPoints, 2)
  }

  getTranslatedSourcePointCoefsArray(translatedSourcePoint: Point): number[] {
    return Polynomial2.getPolynomial2TranslatedSourcePointCoefsArray(
      translatedSourcePoint
    )
  }

  /**
   * Get 1x3 coefsArray, populating the Nx3 coefsArrayMatrix
   * 1 x0 y0 x0^2 y0^2 x0*y0
   * ...
   *
   * @param translatedSourcePoint
   */
  static getPolynomial2TranslatedSourcePointCoefsArray(
    translatedSourcePoint: Point
  ): number[] {
    return [
      1,
      translatedSourcePoint[0],
      translatedSourcePoint[1],
      translatedSourcePoint[0] ** 2,
      translatedSourcePoint[1] ** 2,
      translatedSourcePoint[0] * translatedSourcePoint[1]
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
          translatedSourceNewPoint[1]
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
    const translatedDestinationNewPointPartDerX: Point = [0, 0]
    for (let i = 0; i < 2; i++) {
      translatedDestinationNewPointPartDerX[i] +=
        weightsArrays[i][1] +
        2 * weightsArrays[i][3] * translatedSourceNewPoint[0] +
        weightsArrays[i][5] * translatedSourceNewPoint[1]
    }

    return translatedDestinationNewPointPartDerX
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
    const translatedDestinationNewPointPartDerY: Point = [0, 0]
    for (let i = 0; i < 2; i++) {
      translatedDestinationNewPointPartDerY[i] +=
        weightsArrays[i][2] +
        2 * weightsArrays[i][4] * translatedSourceNewPoint[1] +
        weightsArrays[i][5] * translatedSourceNewPoint[0]
    }

    return translatedDestinationNewPointPartDerY
  }
}
