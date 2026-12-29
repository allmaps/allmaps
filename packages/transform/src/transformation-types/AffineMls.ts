import { BaseTransformation } from './BaseTransformation.js'

import type { Point } from '@allmaps/types'

const nonCollinearMessage = 'Affine MLS requires non-collinear control points'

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

    // Weighted Gram-Schmidt: remove the x component from y and both
    // targets. This avoids subtracting nearly equal products in the
    // covariance determinant when most controls form a tight cluster.
    let xx = 0,
      xy = 0,
      ux = 0,
      vx = 0
    for (let i = 0; i < this.pointCount; i++) {
      const x = source[i][0] - sx - px
      const wx = weights[i] * x
      xx += wx * x
      xy += wx * (source[i][1] - sy - py)
      ux += wx * (target[i][0] - tx - qx)
      vx += wx * (target[i][1] - ty - qy)
    }
    if (!(xx > 0)) throw new Error(nonCollinearMessage)
    const slope = xy / xx
    const a = ux / xx
    const c = vx / xx
    let zz = 0,
      uz = 0,
      vz = 0
    for (let i = 0; i < this.pointCount; i++) {
      const x = source[i][0] - sx - px
      const z = source[i][1] - sy - py - slope * x
      const wz = weights[i] * z
      zz += wz * z
      uz += wz * (target[i][0] - tx - qx - a * x)
      vz += wz * (target[i][1] - ty - qy - c * x)
    }

    // Check near-collinearity once. Query weights can change the condition
    // of an accepted layout without changing its rank.
    const trace = xx + slope * xy + zz
    if (
      !(zz > 0) ||
      (axis === 'validate' && !(xx * zz > 64 * Number.EPSILON * trace ** 2))
    ) {
      throw new Error(nonCollinearMessage)
    }
    const b = uz / zz
    const d = vz / zz
    const x = point[0] - sx - px
    const z = point[1] - sy - py - slope * x
    if (axis === 'value' || axis === 'validate') {
      return [tx + qx + a * x + b * z, ty + qy + c * x + d * z]
    }

    // Differentiate the weighted normal equations in the orthogonal basis.
    // Since z = y - slope * x, an x step changes both coordinates.
    const derivative: Point =
      axis === 0 ? [a - slope * b, c - slope * d] : [b, d]
    if (minDistanceSquared === 0) return derivative
    const hx = x / xx
    const hz = z / zz
    for (let i = 0; i < this.pointCount; i++) {
      const dx = source[i][0] - sx - px
      const dz = source[i][1] - sy - py - slope * dx
      const relativeChange = 2 * (source[i][axis] - point[axis]) * weights[i]
      const change =
        relativeChange * (weights[i] * (1 / total + hx * dx + hz * dz))
      derivative[0] += change * (target[i][0] - tx - qx - a * dx - b * dz)
      derivative[1] += change * (target[i][1] - ty - qy - c * dx - d * dz)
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
