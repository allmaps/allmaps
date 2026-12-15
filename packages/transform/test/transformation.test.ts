import { describe, expect, test } from 'vitest'

// TODO: move to test helper file in /test/
import { expectToBeCloseToArray } from '../../stdlib/test/helper-functions.js'

import {
  GcpTransformer,
  GeneralGcpTransformer,
  Helmert,
  Polynomial1
} from '../src/index.js'

import {
  generalGcps2Identity,
  generalGcps3Identity,
  generalGcps3Polynomial,
  generalGcps9Polynomial2,
  gcps3,
  gcps6,
  gcps10
} from './input/gcps.js'

import { Point } from '@allmaps/types'

describe('Helmert transformation', async () => {
  const generalTransformer = new GeneralGcpTransformer(
    generalGcps2Identity,
    'helmert'
  )
  const sourcePoint: Point = [1, 1]
  const destinationPoint: Point = [1, 1]

  test(`should do an identity transform if input and output coordinates are the same`, () => {
    expectToBeCloseToArray(
      generalTransformer.transformForward(sourcePoint),
      destinationPoint
    )
  })
})

describe('Helmert transformation', async () => {
  const transformer = new GcpTransformer(gcps3, 'helmert')
  const resourcePoint: Point = [100, 100]
  // from custom test using https://github.com/mclaeysb/distortionAnalysis/blob/master/functions/helmert.m
  const geoPoint = [4.925027120153211, 52.46506809004473]

  test(`should have the same output as distortionAnalysis Helmert, and respect different handedness automatically`, () => {
    expectToBeCloseToArray(transformer.transformToGeo(resourcePoint), geoPoint)
  })
})

describe('Helmert transformation with different handeness only specified in transformation', async () => {
  const transformer = new GcpTransformer(gcps3, 'helmert', {
    differentHandedness: false
  })
  const resourcePoint: Point = [100, 100]
  const geoPoint: Point = [4.925027120153211, 52.46506809004473]

  test(`should have the wrong output since handedness should be specified when building transformer`, () => {
    expect(
      transformer.transformToGeo(resourcePoint, {
        // differentHandedness: true
      })[0]
    ).to.not.be.approximately(geoPoint[0], 0.00001)
  })
})

describe('Helmert backward transformation', async () => {
  const transformer = new GcpTransformer(gcps3, 'helmert')
  const resourcePoint: Point = [100, 100]
  const geoPoint: Point = [4.925027120153211, 52.46506809004473]

  test(`should have the correct output, and respect different handedness automatically`, () => {
    expectToBeCloseToArray(
      transformer.transformToResource(geoPoint),
      resourcePoint
    )
  })
})

describe('Helmert roundtrip transformation', async () => {
  const transformer = new GcpTransformer(gcps3, 'helmert')
  const geoPoint: Point = [4.925027120153211, 52.46506809004473]

  test(`should do an exact roundtrip`, () => {
    expectToBeCloseToArray(
      transformer.transformToGeo(transformer.transformToResource(geoPoint)),
      geoPoint
    )
  })
})

describe('Helmert backward transformation with flipped y axis', async () => {
  const transformer = new GcpTransformer(gcps3, 'helmert')
  const resourcePoint: Point = [100, -100]
  const geoPoint: Point = [4.925027120153211, 52.46506809004473]

  test(`should have the correct output with flipped y axis, and respect different handedness automatically`, () => {
    expectToBeCloseToArray(
      transformer.transformToResource(geoPoint, {}, (gcp) => [
        gcp.resource[0],
        -gcp.resource[1]
      ]),
      resourcePoint
    )
  })
})

describe('Polynomial transformation', async () => {
  const generalTransformer = new GeneralGcpTransformer(
    generalGcps3Polynomial,
    'polynomial'
  )
  const sourcePoint: Point = [1, 1]
  const destinationPoint = [6, 14]

  test(`should do a polynomial transform`, () => {
    expectToBeCloseToArray(
      generalTransformer.transformForward(sourcePoint),
      destinationPoint
    )
  })
})

describe('Polynomial Backward transformation', async () => {
  const generalTransformer = new GeneralGcpTransformer(
    generalGcps3Polynomial,
    'polynomial'
  )
  const sourcePoint: Point = [6, 14]
  const destinationPoint = [1, 1]

  test(`should do a roundtrip backward polynomial transform since there are exactly three GCPs`, () => {
    expectToBeCloseToArray(
      generalTransformer.transformBackward(sourcePoint),
      destinationPoint
    )
  })
})

describe('Polynomial numerical stability', async () => {
  const generalTransformer = new GeneralGcpTransformer(
    generalGcps9Polynomial2,
    'polynomial2'
  )
  const rmse = generalTransformer
    .getBackwardTransformation()
    .getDestinationRmse()

  // This test will only succeed if the algorithm is numerically stable,
  // i.e. the matrix to be inverted is well conditionned.
  // This can be acchieved by shifting the points to their midpoint.
  // (Which is ok because since polynomial least-squares fitting is invariant to translating the source origin).
  test(`should have zero RSME because the source points lie on an exact second order polynomial from a 3x3 grid in destination space`, () => {
    expect(rmse).to.be.approximately(0, 0.0001)
  })
})

describe('Polynomial transformation, order 1', async () => {
  const transformer = new GcpTransformer(gcps3, 'polynomial')
  const resourcePoint: Point = [100, 100]
  // from: gdaltransform -output_xy -gcp 518 991 4.9516614 52.4633102 -gcp 4345 2357 5.0480391 52.5123762 -gcp 2647 475 4.9702906 52.5035815
  // with resourcePoint: 100 100
  const geoPoint = [4.92079391286352, 52.4654946986157]

  test(`should have the same output as running GDAL's gdaltransform`, () => {
    expectToBeCloseToArray(transformer.transformToGeo(resourcePoint), geoPoint)
  })
})

describe('Polynomial transformation, order 1, 3 GCPs, roundtrip', async () => {
  const transformer = new GcpTransformer(gcps3, 'polynomial')
  const resourcePoint: Point = [100, 100]

  test(`should do a roundtrip since polynomial1 and 3 GCPs`, () => {
    expectToBeCloseToArray(
      transformer.transformToResource(
        transformer.transformToGeo(resourcePoint)
      ),
      resourcePoint
    )
  })
})

describe('Polynomial transformation, order 1, 6 GCPs, roundtrip', async () => {
  const transformer = new GcpTransformer(gcps6, 'polynomial1')
  const resourcePoint: Point = [1000, 1000]

  test(`should do a roundtrip since exact inverse for polynomial1`, () => {
    expectToBeCloseToArray(
      transformer.transformToResource(
        transformer.transformToGeo(resourcePoint)
      ),
      resourcePoint
    )
  })
})

describe('Polynomial transformation, order 2', async () => {
  const transformer = new GcpTransformer(gcps6, 'polynomial2')
  const resourcePoint: Point = [1000, 1000]
  // from: gdaltransform -output_xy -order 2 -gcp 1344 4098 4.4091165 51.9017125 -gcp 4440 3441 4.5029222 51.9164451 -gcp 3549 4403 4.4764224 51.897309 -gcp 1794 2130 4.4199066 51.9391509 -gcp 3656 2558 4.4775683 51.9324358 -gcp 2656 3558 4.4572643 51.9143043
  // with resourcePoint: 1000 1000
  const geoPoint = [4.36596042386853, 51.9550430503008]

  test(`should have the same output as running GDAL's gdaltransform`, () => {
    expectToBeCloseToArray(transformer.transformToGeo(resourcePoint), geoPoint)
  })
})

describe('Polynomial transformation, order 3', async () => {
  const transformer = new GcpTransformer(gcps10, 'polynomial3')
  const resourcePoint: Point = [10000, 10000]
  // from: gdaltransform -output_xy -order 3 -gcp 6933 3641 -5.6931398 56.1290282 -gcp 6158 1470 -6.2921755 58.5220974 -gcp 9142 2240 -2.1077545 57.687078 -gcp 9626 9058 -1.5642528 50.6648133 -gcp 8387 1447 -3.0589806 58.6152482 -gcp 11709 8644 1.5829224 50.8667829 -gcp 8995 5647 -2.8041724 54.0553335 -gcp 12903 6620 4.7685316 52.9630668 -gcp 8262 9534 -3.6827528 50.2116403 -gcp 6925 9356 -5.7572694 50.055299
  // with input: 10000 10000
  const geoPoint = [-1.34357085609956, 49.7913344676161]

  test(`should have the same output as running GDAL's gdaltransform`, () => {
    expectToBeCloseToArray(transformer.transformToGeo(resourcePoint), geoPoint)
  })
})

describe('Projective transformation', async () => {
  const transformer = new GcpTransformer(gcps6, 'projective')
  const resourcePoint: Point = [1000, 1000]
  const geoPoint = [4.389806859409369, 51.964765824004495] // TODO: Check this in a reference implementation

  test(`should have the same output as (TODO: check reference)`, () => {
    expectToBeCloseToArray(transformer.transformToGeo(resourcePoint), geoPoint)
  })
})

describe('Thin plate spline transformation', async () => {
  const transformer = new GcpTransformer(gcps6, 'thinPlateSpline')
  const resourcePoint: Point = [1000, 1000]
  // from: gdaltransform -output_xy -tps -gcp 1344 4098 4.4091165 51.9017125 -gcp 4440 3441 4.5029222 51.9164451 -gcp 3549 4403 4.4764224 51.897309 -gcp 1794 2130 4.4199066 51.9391509 -gcp 3656 2558 4.4775683 51.9324358 -gcp 2656 3558 4.4572643 51.9143043
  // with resourcePoint: 1000 1000
  const geoPoint = [4.38895777703007, 51.9590841915719]

  test(`should have the same output as running GDAL's gdaltransform`, () => {
    expectToBeCloseToArray(transformer.transformToGeo(resourcePoint), geoPoint)
  })
})

describe('Thin plate spline transformation distortion', async () => {
  const helmertTransformer = new GcpTransformer(gcps6, 'helmert')
  const toGeoHelmertTransformation = helmertTransformer.getToGeoTransformation()

  // TODO getToGeoTransformation shouldn't return a BaseTransformation but a
  // GeoHelmertTransformation. Until then:
  // @ts-expect-error return GeoHelmertTransformation
  const referenceScale = toGeoHelmertTransformation.getMeasures().scale

  const transformer = new GcpTransformer(gcps6, 'thinPlateSpline')
  const resourcePoint: Point = [1000, 1000]
  const distortion = -0.2140907142583906

  test(`should be able to compute distortion`, () => {
    expect(
      transformer.transformToGeo(
        resourcePoint,
        {
          distortionMeasures: ['log2sigma'],
          referenceScale
        },
        (gcpAndDistortions) => gcpAndDistortions.distortions?.get('log2sigma')
      )
    ).to.be.approximately(distortion, 0.000000001)
  })
})

describe('Identity transformation measures', async () => {
  const identityTransformer = new GeneralGcpTransformer(
    generalGcps3Identity,
    'polynomial'
  )
  const ForwardPolynomialTransformation =
    identityTransformer.getForwardTransformation() as Polynomial1

  const measures = ForwardPolynomialTransformation.getMeasures()

  test(`should compute the correct measures`, () => {
    expectToBeCloseToArray(measures.translation, [0, 0])
    expectToBeCloseToArray(measures.scales, [1, 1])
    expectToBeCloseToArray(measures.shears, [0, 0])
  })
})

describe('Polynomial transformation measures', async () => {
  const polynomialTransformer = new GcpTransformer(gcps6, 'polynomial')
  const toGeoPolynomialTransformation =
    polynomialTransformer.getToGeoTransformation() as Polynomial1

  const measures = toGeoPolynomialTransformation.getMeasures()

  test(`should compute the correct measures`, () => {
    expectToBeCloseToArray(
      measures.translation,
      [4.363217511058456, 51.97835197886394]
    )
    expectToBeCloseToArray(
      measures.scales,
      [0.0000302399275081691, 0.000018882223480842257]
    )
    expectToBeCloseToArray(measures.shears, [-0.04617195566746767, 0])
  })
})

describe('Helmert transformation measures', async () => {
  const helmertTransformer = new GcpTransformer(gcps6, 'helmert')
  const toGeoHelmertTransformation =
    helmertTransformer.getToGeoTransformation() as Helmert

  const measures = toGeoHelmertTransformation.getMeasures()

  test(`should compute the correct measures`, () => {
    expectToBeCloseToArray(
      measures.translation,
      [4.375982045749428, 52.001056055345224]
    )
    expect(measures.rotation).to.be.approximately(
      0.05512348344763389,
      0.000000001
    )
    expect(measures.scale).to.be.approximately(
      0.000026305737399091346,
      0.000000001
    )
  })
})
