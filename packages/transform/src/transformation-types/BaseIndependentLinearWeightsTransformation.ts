import { BaseLinearWeightsTransformation } from './BaseLinearWeightsTransformation.js'

import type { Point, Size } from '@allmaps/types'

import type { TransformationType } from '../shared/types.js'

/**
 * Base class for transformation that are a linear combination of weights,
 * where the system of equations for x and y are independent and can hence be solved separately.
 */
export abstract class BaseIndependentLinearWeightsTransformation extends BaseLinearWeightsTransformation {
  abstract coefsArrayMatrices: [number[][], number[][]]
  abstract coefsArrayMatrix: number[][]
  abstract coefsArrayMatricesSize: [Size, Size]
  abstract coefsArrayMatrixSize: Size

  constructor(
    sourcePoints: Point[],
    destinationPoints: Point[],
    type: TransformationType,
    pointCountMinimum: number
  ) {
    super(sourcePoints, destinationPoints, type, pointCountMinimum)
  }

  getCoefsArrayMatrices(): [number[][], number[][]] {
    const coefsArrayMatrix = this.getCoefsArrayMatrix()
    return [coefsArrayMatrix, coefsArrayMatrix]
  }

  abstract getCoefsArrayMatrix(): number[][]

  getTranslatedSourcePointCoefsArrays(
    translatedSourcePoint: Point
  ): [number[], number[]] {
    const translatedSourcePointCoefsArray =
      this.getTranslatedSourcePointCoefsArray(translatedSourcePoint)
    return [translatedSourcePointCoefsArray, translatedSourcePointCoefsArray]
  }

  abstract getTranslatedSourcePointCoefsArray(
    translatedSourcePoint: Point
  ): number[]
}
