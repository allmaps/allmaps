import { newArrayMatrix, translatePoint } from '@allmaps/stdlib'

import { BaseTransformation } from './BaseTransformation.js'
import { solveJointlySvd } from '../shared/solve-functions.js'

import type { Point } from '@allmaps/types'
import { TransformationDataAsFloat64Array } from '../shared/types.js'

/**
 * 2D projective (= perspective) transformation
 *
 * For this transformations, the system of equations is solved for x and y jointly.
 *
 * See for more information:
 * Dubrofsky, Elan. "Homography estimation." Diplomová práce. Vancouver: Univerzita Britské Kolumbie 5 (2009).
 * https://citeseerx.ist.psu.edu/doc/10.1.1.186.4411
 * https://www.cs.ubc.ca/sites/default/files/2022-12/Dubrofsky_Elan.pdf
 */
export class Projective extends BaseTransformation {
  coefsArrayMatrices: [number[][], number[][]]

  weightsArrays?: number[][]

  constructor(sourcePoints: Point[], destinationPoints: Point[]) {
    super(sourcePoints, destinationPoints, 'projective', 4)

    // Construct two Nx9 Matrix projectiveCoefsMatrix
    // −x0 −y0 −1  0   0   0  x'0x0 x'0y0 x'0
    // ...
    // 0   0   0   −x0 −y0 −1 y'0x0 y'0y0 y'0
    // ...
    this.coefsArrayMatrices = [
      newArrayMatrix(this.pointCount, 9, 0),
      newArrayMatrix(this.pointCount, 9, 0)
    ]
    for (let i = 0; i < this.pointCount; i++) {
      this.coefsArrayMatrices[0][i][0] = -this.translatedSourcePoints[i][0]
      this.coefsArrayMatrices[0][i][1] = -this.translatedSourcePoints[i][1]
      this.coefsArrayMatrices[0][i][2] = -1
      this.coefsArrayMatrices[0][i][3] = 0
      this.coefsArrayMatrices[0][i][4] = 0
      this.coefsArrayMatrices[0][i][5] = 0
      this.coefsArrayMatrices[0][i][6] =
        this.translatedDestinationPoints[i][0] *
        this.translatedSourcePoints[i][0]

      this.coefsArrayMatrices[0][i][7] =
        this.translatedDestinationPoints[i][0] *
        this.translatedSourcePoints[i][1]

      this.coefsArrayMatrices[0][i][8] = this.translatedDestinationPoints[i][0]
      this.coefsArrayMatrices[1][i][0] = 0
      this.coefsArrayMatrices[1][i][1] = 0
      this.coefsArrayMatrices[1][i][2] = 0
      this.coefsArrayMatrices[1][i][3] = -this.translatedSourcePoints[i][0]
      this.coefsArrayMatrices[1][i][4] = -this.translatedSourcePoints[i][1]
      this.coefsArrayMatrices[1][i][5] = -1
      this.coefsArrayMatrices[1][i][6] =
        this.translatedDestinationPoints[i][1] *
        this.translatedSourcePoints[i][0]

      this.coefsArrayMatrices[1][i][7] =
        this.translatedDestinationPoints[i][1] *
        this.translatedSourcePoints[i][1]

      this.coefsArrayMatrices[1][i][8] = this.translatedDestinationPoints[i][1]
    }
  }

  solve() {
    this.weightsArrays = solveJointlySvd(
      this.coefsArrayMatrices,
      this.pointCount
    )
  }

  getWeightsArrays(): number[][] {
    if (!this.weightsArrays) {
      this.solve()
    }

    if (!this.weightsArrays) {
      throw new Error('Weights not computed')
    }

    return this.weightsArrays
  }

  evaluateTransformation(sourceNewPoint: Point): Point {
    const translatedSourceNewPoint = translatePoint(
      sourceNewPoint,
      this.sourceMidPoint,
      'subtract'
    )

    const weightsArrays = this.getWeightsArrays()

    const c =
      weightsArrays[0][2] * translatedSourceNewPoint[0] +
      weightsArrays[1][2] * translatedSourceNewPoint[1] +
      weightsArrays[2][2]
    const num1 =
      weightsArrays[0][0] * translatedSourceNewPoint[0] +
      weightsArrays[1][0] * translatedSourceNewPoint[1] +
      weightsArrays[2][0]
    const num2 =
      weightsArrays[0][1] * translatedSourceNewPoint[0] +
      weightsArrays[1][1] * translatedSourceNewPoint[1] +
      weightsArrays[2][1]
    const translatedDestinationNewPoint: Point = [num1 / c, num2 / c]

    return translatePoint(
      translatedDestinationNewPoint,
      this.destinationMidPoint
    )
  }

  evaluatePartialDerivativeX(sourceNewPoint: Point): Point {
    const translatedSourceNewPoint = translatePoint(
      sourceNewPoint,
      this.sourceMidPoint,
      'subtract'
    )

    const weightsArrays = this.getWeightsArrays()

    const c =
      weightsArrays[0][2] * translatedSourceNewPoint[0] +
      weightsArrays[1][2] * translatedSourceNewPoint[1] +
      weightsArrays[2][2]
    const num1 =
      weightsArrays[0][0] * translatedSourceNewPoint[0] +
      weightsArrays[1][0] * translatedSourceNewPoint[1] +
      weightsArrays[2][0]
    const num2 =
      weightsArrays[0][1] * translatedSourceNewPoint[0] +
      weightsArrays[1][1] * translatedSourceNewPoint[1] +
      weightsArrays[2][1]
    const newDestinationPointPartDerX: Point = [
      (c * weightsArrays[0][0] - weightsArrays[0][2] * num1) / c ** 2,
      (c * weightsArrays[0][1] - weightsArrays[0][2] * num2) / c ** 2
    ]

    return newDestinationPointPartDerX
  }

  evaluatePartialDerivativeY(sourceNewPoint: Point): Point {
    const translatedSourceNewPoint = translatePoint(
      sourceNewPoint,
      this.sourceMidPoint,
      'subtract'
    )

    const weightsArrays = this.getWeightsArrays()

    const c =
      weightsArrays[0][2] * translatedSourceNewPoint[0] +
      weightsArrays[1][2] * translatedSourceNewPoint[1] +
      weightsArrays[2][2]
    const num1 =
      weightsArrays[0][0] * translatedSourceNewPoint[0] +
      weightsArrays[1][0] * translatedSourceNewPoint[1] +
      weightsArrays[2][0]
    const num2 =
      weightsArrays[0][1] * translatedSourceNewPoint[0] +
      weightsArrays[1][1] * translatedSourceNewPoint[1] +
      weightsArrays[2][1]
    const newDestinationPointPartDerY: Point = [
      (c * weightsArrays[1][0] - weightsArrays[1][2] * num1) / c ** 2,
      (c * weightsArrays[1][1] - weightsArrays[1][2] * num2) / c ** 2
    ]

    return newDestinationPointPartDerY
  }

  getTransformationDataAsFloat64Array(): TransformationDataAsFloat64Array {
    const weightsArrays = this.getWeightsArrays()

    // Projective: 3x3 matrix flattened column-major
    const flatWeights: number[] = []
    for (let col = 0; col < 3; col++) {
      for (let row = 0; row < 3; row++) {
        flatWeights.push(weightsArrays[col][row])
      }
    }

    return {
      weights: new Float64Array(flatWeights),
      sourcePoints: new Float64Array(0),
      ...this.getMidPointsAsFloat64Arrays()
    }
  }
}
