import {
  newArrayMatrix,
  pasteArrayMatrixInPlace,
  arrayMatrixSize,
  translatePoint
} from '@allmaps/stdlib'

import { BaseLinearWeightsTransformation } from './BaseLinearWeightsTransformation.js'
import { solveJointlyPseudoInverse } from '../shared/solve-functions.js'

import type { Point, Size } from '@allmaps/types'

import type {
  HelmertMeasures,
  TransformationDataAsFloat64Array
} from '../shared/types.js'

/**
 * 2D Helmert transformation (= similarity transformation)
 *
 * This transformation is a composition of a translation, rotation and scaling. There is no shearing.
 *
 * For this transformations, the system of equations is solved for x and y jointly.
 */
export class Helmert extends BaseLinearWeightsTransformation {
  coefsArrayMatrices?: [number[][], number[][]]
  coefsArrayMatricesSize?: [Size, Size]

  weightsArray?: number[]
  weightsArrays?: [number[], number[]]

  measures?: HelmertMeasures

  constructor(
    sourcePoints: Point[],
    destinationPoints: Point[],
    weightsArray?: number[]
  ) {
    super(sourcePoints, destinationPoints, 'helmert', 2)

    this.coefsArrayMatrices = this.getCoefsArrayMatrices()
    this.coefsArrayMatricesSize = this.coefsArrayMatrices.map(
      (coefsArrayMatrix) => arrayMatrixSize(coefsArrayMatrix)
    ) as [[number, number], [number, number]]

    if (weightsArray) {
      this.setWeightsArrays([weightsArray, weightsArray])
    }
  }

  setWeightsArrays(weightsArrays: [number[], number[]]): void {
    super.setWeightsArrays(weightsArrays)
    this.weightsArray = weightsArrays[0]
    this.measures = undefined
  }

  getTranslatedDestinationPointsArrays(): [number[], number[]] {
    return [
      this.translatedDestinationPoints.map((point) => point[0]),
      this.translatedDestinationPoints.map((point) => point[1])
    ]
  }

  getCoefsArrayMatrices(): [number[][], number[][]] {
    const coefsArrayMatrix0 = newArrayMatrix(this.pointCount, 4, 0)
    const coefsArrayMatrix1 = newArrayMatrix(this.pointCount, 4, 0)
    for (let i = 0; i < this.pointCount; i++) {
      const sourcePointCoefsArrays = this.getTranslatedSourcePointCoefsArrays(
        this.translatedSourcePoints[i]
      )
      pasteArrayMatrixInPlace(coefsArrayMatrix0, i, 0, [
        sourcePointCoefsArrays[0]
      ])
      pasteArrayMatrixInPlace(coefsArrayMatrix1, i, 0, [
        sourcePointCoefsArrays[1]
      ])
    }

    return [coefsArrayMatrix0, coefsArrayMatrix1]
  }

  /**
   * Get two 1x4 coefsArrays, populating the 2Nx4 coefsArrayMatrices
   * 1 0 x0 -y0
   * 1 0 x1 -y1
   * ...
   * 0 1 y0 x0
   * 0 1 y1 x1
   * ...
   *
   * @param sourcePoint
   */
  getTranslatedSourcePointCoefsArrays(
    sourcePoint: Point
  ): [number[], number[]] {
    return [
      [1, 0, sourcePoint[0], -sourcePoint[1]],
      [0, 1, sourcePoint[1], sourcePoint[0]]
    ]
  }

  solve() {
    const coefsArrayMatrices = this.getCoefsArrayMatrices()
    this.weightsArray = solveJointlyPseudoInverse(
      coefsArrayMatrices,
      this.translatedDestinationPointsArrays
    )
    this.weightsArrays = [this.weightsArray, this.weightsArray]
  }

  getMeasures(): HelmertMeasures {
    if (!this.measures) {
      const weightsArrays = this.getWeightsArrays()
      const weightsArray = weightsArrays[0]
      const [tx, ty, a, b] = weightsArray

      const [sx, sy] = this.sourceMidPoint
      const [dx, dy] = this.destinationMidPoint

      const scale = Math.sqrt(a ** 2 + b ** 2)
      const rotation = Math.atan2(b, a)
      const translation = [
        dx + tx - a * sx + b * sy,
        dy + ty - a * sy - b * sx
      ] as Point

      this.measures = { scale, rotation, translation }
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
    const weightsArray = weightsArrays[0]

    const translatedDestinationNewPoint: Point = [
      weightsArray[0] +
        weightsArray[2] * translatedSourceNewPoint[0] -
        weightsArray[3] * translatedSourceNewPoint[1],
      weightsArray[1] +
        weightsArray[2] * translatedSourceNewPoint[1] +
        weightsArray[3] * translatedSourceNewPoint[0]
    ]
    // Alternatively, using derived helmert measures
    // this.translation[0] +
    //   this.scale * Math.cos(rotation) * translatedSourceNewPoint[0] -
    //   this.scale * Math.sin(rotation) * translatedSourceNewPoint[1],
    // this.translation[1] +
    //   this.scale * Math.cos(rotation) * translatedSourceNewPoint[1] +
    //   this.scale * Math.sin(rotation) * translatedSourceNewPoint[0]

    return translatePoint(
      translatedDestinationNewPoint,
      this.destinationMidPoint
    )
  }

  evaluatePartialDerivativeX(_sourceNewPoint: Point): Point {
    const weightsArrays = this.getWeightsArrays()
    const weightsArray = weightsArrays[0]

    const newDestinationPointPartDerX: Point = [
      weightsArray[2],
      weightsArray[3]
    ]

    return newDestinationPointPartDerX
  }

  evaluatePartialDerivativeY(_sourceNewPoint: Point): Point {
    const weightsArrays = this.getWeightsArrays()
    const weightsArray = weightsArrays[0]

    const newDestinationPointPartDerY: Point = [
      -weightsArray[3],
      weightsArray[2]
    ]

    return newDestinationPointPartDerY
  }

  getTransformationDataAsFloat64Array(): TransformationDataAsFloat64Array {
    const weightsArrays = this.getWeightsArrays()
    const weightsArray = weightsArrays[0]

    // Helmert: [w0, w1, w2, w3]
    return {
      weights: new Float64Array(weightsArray),
      sourcePoints: new Float64Array(0),
      ...this.getMidPointsAsFloat64Arrays()
    }
  }

  getInverseTransformation(): Helmert {
    return new Helmert(
      this.destinationPoints,
      this.sourcePoints,
      Helmert.invertWeightsArray(this.getWeightsArrays()[0])
    )
  }

  static invertWeightsArray(w: number[]): number[] {
    const denominator = w[2] ** 2 + w[3] ** 2
    return [
      -(w[0] * w[2] + w[1] * w[3]) / denominator,
      (w[0] * w[3] - w[1] * w[2]) / denominator,
      w[2] / denominator,
      -w[3] / denominator
    ]
  }
}
