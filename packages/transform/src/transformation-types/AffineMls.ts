import { BaseTransformation } from './BaseTransformation.js'

import type { Point } from '@allmaps/types'

/**
 * Affine moving least squares with inverse squared distance weights.
 * See Schaefer, McPhail and Warren, Image Deformation Using Moving Least Squares.
 */
export class AffineMls extends BaseTransformation {
  /** No global coefficients are stored because each query has its own fit. */
  weightsArrays?: object

  /**
   * Fit an affine map locally using inverse squared distance weights.
   *
   * @param sourcePoints - Distinct, non-collinear control locations.
   * @param destinationPoints - Corresponding target locations, in the same order.
   * @returns An affine moving least squares transformation.
   */
  constructor(sourcePoints: Point[], destinationPoints: Point[]) {
    super(sourcePoints, destinationPoints, 'affineMls', 3)
    this.solve()
  }

  /**
   * Validate the control pairs before evaluating any local fits.
   *
   * @returns Nothing. Throws if the fit is underdetermined.
   */
  solve() {
    if (this.sourcePoints.length !== this.destinationPoints.length) {
      throw new Error('Expected one destination for each source point')
    }
    const unique = new Set(this.sourcePoints.map(([x, y]) => x + ',' + y))
    if (unique.size !== this.pointCount) {
      throw new Error('Affine MLS requires distinct source control points')
    }
    // Validate the fit even when the midpoint itself is a control.
    this.#evaluate(this.sourceMidPoint, 'validate')
  }

  /**
   * Apply the local fit at a source point.
   *
   * @param point - Query location in source coordinates.
   * @returns The transformed point in destination coordinates.
   */
  evaluateTransformation(point: Point): Point {
    return this.#evaluate(point, 'value')
  }

  /**
   * Differentiate the fitted map along the source x axis.
   *
   * @param point - Query location in source coordinates.
   * @returns The derivatives of the two destination coordinates with respect to x.
   */
  evaluatePartialDerivativeX(point: Point): Point {
    return this.#evaluate(point, 0)
  }

  /**
   * Differentiate the fitted map along the source y axis.
   *
   * @param point - Query location in source coordinates.
   * @returns The derivatives of the two destination coordinates with respect to y.
   */
  evaluatePartialDerivativeY(point: Point): Point {
    return this.#evaluate(point, 1)
  }

  #evaluate(point: Point, axis: 0 | 1 | 'value' | 'validate'): Point {
    const source = this.sourcePoints
    const target = this.destinationPoints
    const weights: number[] = []
    let nearest = 0
    let minDistanceSquared = Infinity
    for (let i = 0; i < this.pointCount; i++) {
      const dx = point[0] - source[i][0]
      const dy = point[1] - source[i][1]
      const squaredDistance = dx * dx + dy * dy
      if (squaredDistance === 0 && axis === 'value') {
        return [...target[i]]
      }
      if (squaredDistance < minDistanceSquared) {
        nearest = i
        minDistanceSquared = squaredDistance
      }
      weights.push(squaredDistance === 0 ? 0 : 1 / squaredDistance)
    }

    // Use the nearest pair as the origin. Its small residual must survive
    // multiplication by the derivative of its large inverse-distance weight.
    const [sx, sy] = source[nearest]
    const [tx, ty] = target[nearest]
    let total = 0
    let px = 0,
      py = 0,
      qx = 0,
      qy = 0
    if (minDistanceSquared !== 0) {
      for (let i = 0; i < this.pointCount; i++) {
        const weight = weights[i]
        total += weight
        px += weight * (source[i][0] - sx)
        py += weight * (source[i][1] - sy)
        qx += weight * (target[i][0] - tx)
        qy += weight * (target[i][1] - ty)
      }
      px /= total
      py /= total
      qx /= total
      qy /= total
    }

    // Form the two-by-two covariance and cross-covariance matrices.
    let xx = 0,
      xy = 0,
      yy = 0
    let ux = 0,
      uy = 0,
      vx = 0,
      vy = 0
    for (let i = 0; i < this.pointCount; i++) {
      const x = source[i][0] - sx - px
      const y = source[i][1] - sy - py
      const u = target[i][0] - tx - qx
      const v = target[i][1] - ty - qy
      const wx = weights[i] * x
      const wy = weights[i] * y
      xx += wx * x
      xy += wx * y
      yy += wy * y
      ux += wx * u
      uy += wy * u
      vx += wx * v
      vy += wy * v
    }
    const det = xx * yy - xy * xy
    if (!(det > 64 * Number.EPSILON * (xx + yy) ** 2)) {
      throw new Error('Affine MLS requires non-collinear control points')
    }
    const a = (ux * yy - uy * xy) / det
    const b = (uy * xx - ux * xy) / det
    const c = (vx * yy - vy * xy) / det
    const d = (vy * xx - vx * xy) / det
    const x = point[0] - sx - px
    const y = point[1] - sy - py
    if (axis === 'value' || axis === 'validate') {
      return [tx + qx + a * x + b * y, ty + qy + c * x + d * y]
    }

    // Differentiate the weighted normal equations. Away from a control,
    // the derivative includes the effect of the changing weights on the fit.
    const derivative: Point = axis === 0 ? [a, c] : [b, d]
    if (minDistanceSquared === 0) return derivative
    const hx = (yy * x - xy * y) / det
    const hy = (xx * y - xy * x) / det
    for (let i = 0; i < this.pointCount; i++) {
      const dx = source[i][0] - sx - px
      const dy = source[i][1] - sy - py
      const relativeChange = 2 * (source[i][axis] - point[axis]) * weights[i]
      const change =
        relativeChange * (weights[i] * (1 / total + hx * dx + hy * dy))
      derivative[0] += change * (target[i][0] - tx - qx - a * dx - b * dy)
      derivative[1] += change * (target[i][1] - ty - qy - c * dx - d * dy)
    }
    return derivative
  }

  /**
   * The current WASM renderer has no affine MLS evaluator.
   *
   * @returns Never returns. Throws when asked for WASM coefficients.
   */
  getTransformationDataAsFloat64Array(): never {
    throw new Error('The WASM renderer does not support affine MLS')
  }
}
