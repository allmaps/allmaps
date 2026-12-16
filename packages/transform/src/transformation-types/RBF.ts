import {
  arrayMatrixSize,
  newArrayMatrix,
  newBlockArrayMatrix,
  pasteArrayMatrixInPlace,
  translatePoint,
  transposeArrayMatrix
} from '@allmaps/stdlib'

import { Polynomial1 } from './Polynomial1.js'
import { BaseIndependentLinearWeightsTransformation } from './BaseIndependentLinearWeightsTransformation.js'
import { solveIndependentlyInverse } from '../shared/solve-functions.js'

import type {
  KernelFunction,
  NormFunction,
  TransformationDataAsFloat64Array,
  TransformationType
} from '../shared/types.js'

import type { Point, Size } from '@allmaps/types'

/**
 * 2D Radial Basis Functions transformation
 *
 * See notebook https://observablehq.com/d/0b57d3b587542794 for code source and explanation
 */
export class RBF extends BaseIndependentLinearWeightsTransformation {
  kernelFunction: KernelFunction
  normFunction: NormFunction

  epsilon?: number

  coefsArrayMatrices: [number[][], number[][]]
  coefsArrayMatrix: number[][]
  coefsArrayMatricesSize: [Size, Size]
  coefsArrayMatrixSize: Size

  weightsArrays?: [number[], number[]]
  rbfWeightsArrays?: [number[], number[]]
  affineWeightsArrays?: [number[], number[]]

  constructor(
    sourcePoints: Point[],
    destinationPoints: Point[],
    kernelFunction: KernelFunction,
    normFunction: NormFunction,
    type: TransformationType,
    epsilon?: number
  ) {
    super(sourcePoints, destinationPoints, type, 3)

    this.kernelFunction = kernelFunction
    this.normFunction = normFunction

    this.epsilon = epsilon

    // Note: getCoefsArrayMatrices can not be moved to the parent class's constructor
    // since for this class it uses properties (normFunction, kernelFunction, epsilon)
    // which are only defined after super()
    this.coefsArrayMatrices = this.getCoefsArrayMatrices()
    this.coefsArrayMatrix = this.coefsArrayMatrices[0]
    this.coefsArrayMatricesSize = this.coefsArrayMatrices.map(
      (coefsArrayMatrix) => arrayMatrixSize(coefsArrayMatrix)
    ) as [[number, number], [number, number]]
    this.coefsArrayMatrixSize = arrayMatrixSize(this.coefsArrayMatrix)
  }

  getTranslatedDestinationPointsArrays(): [number[], number[]] {
    return [
      [...this.translatedDestinationPoints, [0, 0], [0, 0], [0, 0]].map(
        (point) => point[0]
      ),
      [...this.translatedDestinationPoints, [0, 0], [0, 0], [0, 0]].map(
        (point) => point[1]
      )
    ]
  }

  getCoefsArrayMatrix(): number[][] {
    // Pre-compute kernelsArrayMatrix: fill normsArrayMatrix
    // with the point to point distances between all control points
    const normsArrayMatrix = newArrayMatrix(this.pointCount, this.pointCount, 0)
    for (let i = 0; i < this.pointCount; i++) {
      for (let j = 0; j < this.pointCount; j++) {
        normsArrayMatrix[i][j] = this.normFunction(
          this.translatedSourcePoints[i],
          this.translatedSourcePoints[j]
        )
      }
    }

    // If it's not provided, and if it's an input to the kernelFunction,
    // compute epsilon as the average distance between the control points
    if (this.epsilon === undefined) {
      const normsSum = normsArrayMatrix
        .map((row) => row.reduce((a, c) => a + c, 0))
        .reduce((a, c) => a + c, 0)
      this.epsilon = normsSum / (Math.pow(this.pointCount, 2) - this.pointCount)
    }

    // Finish the computation of kernelsArrayMatrix by applying the requested kernel function
    const kernelCoefsArrayMatrix = newArrayMatrix(
      this.pointCount,
      this.pointCount,
      0
    )
    for (let i = 0; i < this.pointCount; i++) {
      for (let j = 0; j < this.pointCount; j++) {
        kernelCoefsArrayMatrix[i][j] = this.kernelFunction(
          normsArrayMatrix[i][j],
          {
            epsilon: this.epsilon
          }
        )
      }
    }

    // Construct Nx3 affineCoefsArrayMatrix
    // 1 x0 y0
    // 1 x1 y1
    // 1 x2 y2
    // ...
    const affineCoefsArrayMatrix = newArrayMatrix(this.pointCount, 3, 0)
    for (let i = 0; i < this.pointCount; i++) {
      pasteArrayMatrixInPlace(affineCoefsArrayMatrix, i, 0, [
        Polynomial1.getPolynomial1TranslatedSourcePointCoefsArray(
          this.translatedSourcePoints[i]
        )
      ])
    }

    // Construct 3x3 zerosArrayMatrix
    const zerosArrayMatrix = newArrayMatrix(3, 3, 0)

    // Combine kernelsArrayMatrix and affineCoefsArrayMatrix
    // into new coefsArrayMatrix, to include the affine transformation
    const coefsArrayMatrix = newBlockArrayMatrix([
      [kernelCoefsArrayMatrix, affineCoefsArrayMatrix],
      [transposeArrayMatrix(affineCoefsArrayMatrix), zerosArrayMatrix]
    ])

    return coefsArrayMatrix
  }

  /**
   * Get 1x(N+3) coefsArray, populating the (N+3)x(N+3) coefsArrayMatrix
   *
   * The coefsArray has a 1xN kernel part and a 1x3 affine part.
   *
   * @param translatedSourcePoint
   */
  getTranslatedSourcePointCoefsArray(translatedSourcePoint: Point): number[] {
    return [
      ...this.getRbfKernelTranslatedSourcePointCoefsArray(
        translatedSourcePoint
      ),
      ...Polynomial1.getPolynomial1TranslatedSourcePointCoefsArray(
        translatedSourcePoint
      )
    ]
  }

  getRbfKernelTranslatedSourcePointCoefsArray(
    translatedSourcePoint: Point
  ): number[] {
    const kernelSourcePointCoefsArray: number[] = []

    for (let i = 0; i < this.pointCount; i++) {
      kernelSourcePointCoefsArray.push(
        this.kernelFunction(
          this.normFunction(
            this.translatedSourcePoints[i],
            translatedSourcePoint
          ),
          {
            epsilon: this.epsilon
          }
        )
      )
    }

    return kernelSourcePointCoefsArray
  }

  setWeightsArrays(weightsArrays: object, epsilon?: number): void {
    if (epsilon) {
      this.epsilon = epsilon
    }
    this.rbfWeightsArrays = undefined
    this.affineWeightsArrays = undefined

    super.setWeightsArrays(weightsArrays)
  }

  /**
   * Solve the x and y components independently.
   *
   * This uses the exact inverse to compute (for each component, using the same coefs for both)
   * the exact solution for the system of linear equations
   * which is (in general) invertable to an exact solution.
   *
   * This wil result in a weights array for each component with rbf weights and affine weights.
   */
  solve() {
    this.weightsArrays = solveIndependentlyInverse(
      this.coefsArrayMatrix,
      this.translatedDestinationPointsArrays
    )

    this.processWeightsArrays()
  }

  processWeightsArrays() {
    const weightsArrays = this.getWeightsArrays()

    this.rbfWeightsArrays = weightsArrays.map((array) =>
      array.slice(0, this.pointCount)
    ) as [number[], number[]]
    this.affineWeightsArrays = weightsArrays.map((array) =>
      array.slice(this.pointCount)
    ) as [number[], number[]]
  }

  getRbfAndAffineWeightsArrays(): {
    rbfWeightsArrays: [number[], number[]]
    affineWeightsArrays: [number[], number[]]
  } {
    if (!this.rbfWeightsArrays || !this.affineWeightsArrays) {
      this.processWeightsArrays()
    }

    const rbfWeightsArrays = this.rbfWeightsArrays
    const affineWeightsArrays = this.affineWeightsArrays

    if (!rbfWeightsArrays) {
      throw new Error('RBF Weights not computed')
    }
    if (!affineWeightsArrays) {
      throw new Error('Affine Weights not computed')
    }

    return { rbfWeightsArrays, affineWeightsArrays }
  }

  evaluateTransformation(sourceNewPoint: Point): Point {
    const translatedSourceNewPoint = translatePoint(
      sourceNewPoint,
      this.sourceMidPoint,
      'subtract'
    )

    const { rbfWeightsArrays, affineWeightsArrays } =
      this.getRbfAndAffineWeightsArrays()

    const kernelOptions = { epsilon: this.epsilon }

    // Compute the distances of that point to all control points
    // and sum the weighted contributions of the input point
    let sum0 = 0
    let sum1 = 0
    for (let index = 0; index < this.translatedSourcePoints.length; index++) {
      const dist = this.normFunction(
        translatedSourceNewPoint,
        this.translatedSourcePoints[index]
      )
      const k = this.kernelFunction(dist, kernelOptions)
      sum0 += k * rbfWeightsArrays[0][index]
      sum1 += k * rbfWeightsArrays[1][index]
    }

    const translatedDestinationNewPoint = [
      sum0 +
        affineWeightsArrays[0][0] +
        affineWeightsArrays[0][1] * translatedSourceNewPoint[0] +
        affineWeightsArrays[0][2] * translatedSourceNewPoint[1],
      sum1 +
        affineWeightsArrays[1][0] +
        affineWeightsArrays[1][1] * translatedSourceNewPoint[0] +
        affineWeightsArrays[1][2] * translatedSourceNewPoint[1]
    ] as Point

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

    const { rbfWeightsArrays, affineWeightsArrays } =
      this.getRbfAndAffineWeightsArrays()

    const kernelOptions = { derivative: 1, epsilon: this.epsilon }

    let sum0 = 0
    let sum1 = 0
    for (let index = 0; index < this.translatedSourcePoints.length; index++) {
      const dist = this.normFunction(
        translatedSourceNewPoint,
        this.translatedSourcePoints[index]
      )
      if (dist === 0) continue

      const k = this.kernelFunction(dist, kernelOptions)
      const term =
        k *
        ((translatedSourceNewPoint[0] - this.translatedSourcePoints[index][0]) /
          dist)
      sum0 += term * rbfWeightsArrays[0][index]
      sum1 += term * rbfWeightsArrays[1][index]
    }

    const translatedDestinationNewPointPartDerX = [
      sum0 + affineWeightsArrays[0][1],
      sum1 + affineWeightsArrays[1][1]
    ] as Point

    return translatedDestinationNewPointPartDerX
  }

  evaluatePartialDerivativeY(sourceNewPoint: Point): Point {
    const translatedSourceNewPoint = translatePoint(
      sourceNewPoint,
      this.sourceMidPoint,
      'subtract'
    )

    const { rbfWeightsArrays, affineWeightsArrays } =
      this.getRbfAndAffineWeightsArrays()

    const kernelOptions = { derivative: 1, epsilon: this.epsilon }

    let sum0 = 0
    let sum1 = 0
    for (let index = 0; index < this.translatedSourcePoints.length; index++) {
      const dist = this.normFunction(
        translatedSourceNewPoint,
        this.translatedSourcePoints[index]
      )
      if (dist === 0) continue

      const k = this.kernelFunction(dist, kernelOptions)
      const term =
        k *
        ((translatedSourceNewPoint[1] - this.translatedSourcePoints[index][1]) /
          dist)
      sum0 += term * rbfWeightsArrays[0][index]
      sum1 += term * rbfWeightsArrays[1][index]
    }

    const newDestinationPointPartDerY = [
      sum0 + affineWeightsArrays[0][2],
      sum1 + affineWeightsArrays[1][2]
    ] as Point

    return newDestinationPointPartDerY
  }

  getTransformationDataAsFloat64Array(): TransformationDataAsFloat64Array {
    const { rbfWeightsArrays, affineWeightsArrays } =
      this.getRbfAndAffineWeightsArrays()

    const n = this.translatedSourcePoints.length

    // Format: [n, rbfWx[n], rbfWy[n], affineWx[3], affineWy[3]]
    const weights = new Float64Array(1 + 2 * n + 6)
    weights[0] = n

    for (let i = 0; i < n; i++) {
      weights[1 + i] = rbfWeightsArrays[0][i]
    }
    for (let i = 0; i < n; i++) {
      weights[1 + n + i] = rbfWeightsArrays[1][i]
    }
    for (let i = 0; i < 3; i++) {
      weights[1 + 2 * n + i] = affineWeightsArrays[0][i]
    }
    for (let i = 0; i < 3; i++) {
      weights[1 + 2 * n + 3 + i] = affineWeightsArrays[1][i]
    }

    // Flatten source points
    const flatSourcePoints = new Float64Array(n * 2)
    for (let i = 0; i < n; i++) {
      flatSourcePoints[i * 2] = this.translatedSourcePoints[i][0]
      flatSourcePoints[i * 2 + 1] = this.translatedSourcePoints[i][1]
    }

    return {
      weights,
      sourcePoints: flatSourcePoints,
      ...this.getMidPointsAsFloat64Arrays()
    }
  }
}
