import fs from 'fs'
import path from 'path'

import { describe, expect, test } from 'vitest'

import type { Rcp } from '../src/types.js'

// TODO: move to test helper file in /test/
import {
  expectToBeCloseToArrayArray,
  expectToBeCloseToArray
} from '../../stdlib/test/helper-functions.js'

import { rcps0, rcps0Extra, rcps1, rcps2, rcps11, rcps } from './input/rcps.js'

import { AttachedTransformation } from '../src/AttachedTransformation.js'

import { lonLatProjection } from '@allmaps/project'

// import { generateAnnotation } from '@allmaps/annotation'

export const inputDir = './test/input'

export function readJSONFile(filename: string) {
  return JSON.parse(fs.readFileSync(filename, 'utf-8'))
}

const georeferencedMap0 = readJSONFile(
  path.join(inputDir, 'georeferenced-map-diemer-meer-0.json')
)
const georeferencedMap1 = readJSONFile(
  path.join(inputDir, 'georeferenced-map-diemer-meer-1.json')
)
const georeferencedMap2 = readJSONFile(
  path.join(inputDir, 'georeferenced-map-diemer-meer-2.json')
)
const georeferencedMap3 = readJSONFile(
  path.join(inputDir, 'georeferenced-map-diemer-meer-3.json')
)

describe('Create attachments from RCPs', () => {
  test(`should throw when less then two maps`, () => {
    expect(() =>
      AttachedTransformation.fromGeoreferencedMaps([georeferencedMap0], rcps)
    ).to.throw()
  })

  test(`should throw when there are no RCPs corresponding to any map`, () => {
    expect(() =>
      AttachedTransformation.fromGeoreferencedMaps(
        [georeferencedMap0, georeferencedMap1],
        [...rcps2]
      )
    ).to.throw()
  })

  test(`should throw when there are no RCPs that occure at least two times`, () => {
    expect(() =>
      AttachedTransformation.fromGeoreferencedMaps(
        [georeferencedMap0, georeferencedMap1],
        [...rcps0]
      )
    ).to.throw()
  })

  test(`should create a stape when two RCPs with the same id`, () => {
    const attachedtransformation = AttachedTransformation.fromGeoreferencedMaps(
      [georeferencedMap0, georeferencedMap1],
      [...rcps0, ...rcps1]
    )

    expect(attachedtransformation.attachments.length).to.equal(1)
  })

  test(`should create multiple stapes when more then two RCPs with the same id`, () => {
    const attachedtransformation = AttachedTransformation.fromGeoreferencedMaps(
      [georeferencedMap0, georeferencedMap1, georeferencedMap2],
      [...rcps0, ...rcps1, ...rcps2]
    )

    expect(attachedtransformation.attachments.length).to.equal(4)
  })
})

describe('Coefs matrix for two maps', () => {
  test(`should build the correct destination points arrays`, () => {
    const attachedtransformation = AttachedTransformation.fromGeoreferencedMaps(
      [georeferencedMap0, georeferencedMap1],
      rcps11,
      { transformationType: 'polynomial' }
    )

    const resultDestinationPointsArrays = [
      [
        -812.5654910963494, 904.9940643020673, -92.42857320571784,
        434.22022708761506, -1045.7390071616974, 611.5187800739659,
        -1252.4741441635415
      ],
      [
        421.77439817693084, 265.63996731489897, -687.4143654899672,
        1052.7948930216953, -262.25967787671834, -790.535215142183,
        -2528.634282749146
      ]
    ]

    expectToBeCloseToArrayArray(
      attachedtransformation.translatedDestinationPointsArrays,
      resultDestinationPointsArrays
    )

    const resultCoefsArrayMatrix = [
      [1, 875.3333333333335, -751, 0, 0, 0],
      [1, -1227.6666666666665, -38, 0, 0, 0],
      [1, 352.3333333333335, 789, 0, 0, 0],
      [0, 0, 0, 1, -897.3333333333333, -1152.3333333333335],
      [0, 0, 0, 1, 1345.6666666666667, -31.333333333333485],
      [0, 0, 0, 1, -448.33333333333326, 1183.6666666666665],
      [1, 1308.3333333333335, 1538, -1, 1043.3333333333333, 1168.3333333333335]
    ]

    expectToBeCloseToArrayArray(
      attachedtransformation.coefsArrayMatrix,
      resultCoefsArrayMatrix
    )
  })
})

describe('Process transformation type', () => {
  test(`should create create a different coefs matrix depending on the transformation type`, () => {
    const attachedtransformation = AttachedTransformation.fromGeoreferencedMaps(
      [georeferencedMap0, georeferencedMap1],
      rcps11,
      { transformationType: 'thinPlateSpline' }
    )
    const polynomialAttachedTransformation =
      AttachedTransformation.fromGeoreferencedMaps(
        [georeferencedMap0, georeferencedMap1],
        rcps11,
        { transformationType: 'polynomial' }
      )

    const resultThinPlateSplineCoefsArrayMatrix = [
      [
        0, 37995769.084864564, 19558388.536068127, 1, 875.3333333333335, -751,
        0, 0, 0, 0, 0, 0
      ],
      [
        37995769.084864564, 0, 23808730.357015487, 1, -1227.6666666666665, -38,
        0, 0, 0, 0, 0, 0
      ],
      [
        19558388.536068127, 23808730.357015487, 0, 1, 352.3333333333335, 789, 0,
        0, 0, 0, 0, 0
      ],
      [1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [
        875.3333333333335, -1227.6666666666665, 352.3333333333335, 0, 0, 0, 0,
        0, 0, 0, 0, 0
      ],
      [-751, -38, 789, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [
        0, 0, 0, 0, 0, 0, 0, 49214077.569569476, 43991048.06955667, 1,
        -897.3333333333333, -1152.3333333333335
      ],
      [
        0, 0, 0, 0, 0, 0, 49214077.569569476, 0, 36059541.99994082, 1,
        1345.6666666666667, -31.333333333333485
      ],
      [
        0, 0, 0, 0, 0, 0, 43991048.06955667, 36059541.99994082, 0, 1,
        -448.33333333333326, 1183.6666666666665
      ],
      [0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0],
      [
        0, 0, 0, 0, 0, 0, -897.3333333333333, 1345.6666666666667,
        -448.33333333333326, 0, 0, 0
      ],
      [
        0, 0, 0, 0, 0, 0, -1152.3333333333335, -31.333333333333485,
        1183.6666666666665, 0, 0, 0
      ],
      [
        42078047.68792894, 71335080.31185733, 10475095.37333356, 1,
        1308.3333333333335, 1538, -107635.12760934648, -55165726.738789655,
        -45875151.77560169, -1, 1043.3333333333333, 1168.3333333333335
      ]
    ]

    const polynomialResult = [
      [1, 875.3333333333335, -751, 0, 0, 0],
      [1, -1227.6666666666665, -38, 0, 0, 0],
      [1, 352.3333333333335, 789, 0, 0, 0],
      [0, 0, 0, 1, -897.3333333333333, -1152.3333333333335],
      [0, 0, 0, 1, 1345.6666666666667, -31.333333333333485],
      [0, 0, 0, 1, -448.33333333333326, 1183.6666666666665],
      [1, 1308.3333333333335, 1538, -1, 1043.3333333333333, 1168.3333333333335]
    ]

    expectToBeCloseToArrayArray(
      attachedtransformation.coefsArrayMatrix,
      resultThinPlateSplineCoefsArrayMatrix
    )
    expectToBeCloseToArrayArray(
      polynomialAttachedTransformation.coefsArrayMatrix,
      polynomialResult
    )
  })
})

describe('Coefs matrix for more then two maps', () => {
  test(`should build the right coefs matrix`, () => {
    const attachedtransformation = AttachedTransformation.fromGeoreferencedMaps(
      [georeferencedMap0, georeferencedMap1, georeferencedMap2],
      rcps11,
      { transformationType: 'polynomial' }
    )

    const resultCoefsArrayMatrix = [
      [1, 875.3333333333335, -751, 0, 0, 0, 0, 0, 0],
      [1, -1227.6666666666665, -38, 0, 0, 0, 0, 0, 0],
      [1, 352.3333333333335, 789, 0, 0, 0, 0, 0, 0],
      [0, 0, 0, 1, -897.3333333333333, -1152.3333333333335, 0, 0, 0],
      [0, 0, 0, 1, 1345.6666666666667, -31.333333333333485, 0, 0, 0],
      [0, 0, 0, 1, -448.33333333333326, 1183.6666666666665, 0, 0, 0],
      [0, 0, 0, 0, 0, 0, 1, -536.3333333333335, -819.3333333333335],
      [0, 0, 0, 0, 0, 0, 1, -66.33333333333348, 1015.6666666666665],
      [0, 0, 0, 0, 0, 0, 1, 602.6666666666665, -196.33333333333348],
      [
        1, 1308.3333333333335, 1538, -1, 1043.3333333333333, 1168.3333333333335,
        0, 0, 0
      ],
      [
        1, 1308.3333333333335, 1538, 0, 0, 0, -1, -919.6666666666665,
        1054.3333333333335
      ]
    ]

    expectToBeCloseToArrayArray(
      attachedtransformation.coefsArrayMatrix,
      resultCoefsArrayMatrix
    )
  })
})

describe('Solve four maps attached together and evaluate points', () => {
  test(`should return maps with extra gcps`, () => {
    const attachedtransformation = AttachedTransformation.fromGeoreferencedMaps(
      [
        georeferencedMap0,
        georeferencedMap1,
        georeferencedMap2,
        georeferencedMap3
      ],
      rcps11,
      {
        transformationType: 'polynomial'
      }
    )
    const resultingGeoreferencedMaps =
      attachedtransformation.toGeoreferencedMaps()
    // console.log(JSON.stringify(generateAnnotation(resultingGeoreferencedMaps)))
    // console.log(
    //   `https://viewer.allmaps.org/?data=${encodeURIComponent(JSON.stringify(generateAnnotation(resultingGeoreferencedMaps[0])))}`
    // )
    // console.log(
    //   resultingGeoreferencedMaps
    //     .map((georeferencedMap) => georeferencedMap.gcps)
    //     .flat(1)
    // )
    expect(resultingGeoreferencedMaps[0].gcps.length).to.equal(4)
    expect(resultingGeoreferencedMaps[1].gcps.length).to.equal(4)
    expect(resultingGeoreferencedMaps[2].gcps.length).to.equal(4)
    expect(resultingGeoreferencedMaps[3].gcps.length).to.equal(4)
    expectToBeCloseToArray(
      resultingGeoreferencedMaps[0].gcps[3].geo,
      [4.941781094220815, 52.34760910486503]
    )
    expectToBeCloseToArray(
      resultingGeoreferencedMaps[1].gcps[3].geo,
      [4.941781094220815, 52.34760910486503]
    )
    expectToBeCloseToArray(
      resultingGeoreferencedMaps[2].gcps[3].geo,
      [4.941781094220815, 52.34760910486503]
    )
    expectToBeCloseToArray(
      resultingGeoreferencedMaps[3].gcps[3].geo,
      [4.941781094220815, 52.34760910486503]
    )
  })
  test(`should have an option to not average out attachments`, () => {
    const attachedtransformation = AttachedTransformation.fromGeoreferencedMaps(
      [
        georeferencedMap0,
        georeferencedMap1,
        georeferencedMap2,
        georeferencedMap3
      ],
      rcps11,
      {
        transformationType: 'polynomial'
      }
    )
    const resultingGeoreferencedMaps =
      attachedtransformation.toGeoreferencedMaps()
    expect(resultingGeoreferencedMaps[0].gcps.length).to.equal(4)
    expectToBeCloseToArray(
      resultingGeoreferencedMaps[0].gcps[3].geo,
      [4.941802674315016, 52.34761267868184]
    )
  })
  test(`should have an option to evaluate source points`, () => {
    const attachedtransformation = AttachedTransformation.fromGeoreferencedMaps(
      [
        georeferencedMap0,
        georeferencedMap1,
        georeferencedMap2,
        georeferencedMap3
      ],
      [...rcps11, ...rcps0Extra],
      {
        transformationType: 'polynomial',
        evaluateSingleScps: true
      }
    )
    const resultingGeoreferencedMaps =
      attachedtransformation.toGeoreferencedMaps()
    expect(resultingGeoreferencedMaps[0].gcps.length).to.equal(5)
    expectToBeCloseToArray(
      resultingGeoreferencedMaps[0].gcps[4].geo,
      [4.947168483334695, 52.348177872139445]
    )
  })
  test(`should have an option to re-evaluate gcps`, () => {
    const attachedtransformation = AttachedTransformation.fromGeoreferencedMaps(
      [
        georeferencedMap0,
        georeferencedMap1,
        georeferencedMap2,
        georeferencedMap3
      ],
      rcps11,
      {
        transformationType: 'polynomial',
        evaluateGcps: true
      }
    )
    const resultingGeoreferencedMaps =
      attachedtransformation.toGeoreferencedMaps()
    expect(resultingGeoreferencedMaps[0].gcps.length).to.equal(4)
    expectToBeCloseToArray(
      resultingGeoreferencedMaps[0].gcps[0].geo,
      [4.940600532043473, 52.35798815901273]
    )
  })
  test(`should have an option to remove existing gcps`, () => {
    const attachedtransformation = AttachedTransformation.fromGeoreferencedMaps(
      [
        georeferencedMap0,
        georeferencedMap1,
        georeferencedMap2,
        georeferencedMap3
      ],
      rcps11,
      {
        transformationType: 'polynomial',
        removeExistingGcps: true
      }
    )
    const resultingGeoreferencedMaps =
      attachedtransformation.toGeoreferencedMaps()
    expect(resultingGeoreferencedMaps[0].gcps.length).to.equal(1)
    expectToBeCloseToArray(
      resultingGeoreferencedMaps[0].gcps[0].geo,
      [4.941781094220815, 52.34760910486503]
    )
  })
  test(`should have an option to remove existing gcps and work with multiple annotations`, () => {
    const attachedtransformation = AttachedTransformation.fromGeoreferencedMaps(
      [
        georeferencedMap0,
        georeferencedMap1,
        georeferencedMap2,
        georeferencedMap3
      ],
      rcps,
      {
        transformationType: 'polynomial',
        removeExistingGcps: true
      }
    )
    const resultingGeoreferencedMaps =
      attachedtransformation.toGeoreferencedMaps()
    // console.log(JSON.stringify(generateAnnotation(resultingGeoreferencedMaps)))
    // console.log(
    //   `https://viewer.allmaps.org/?data=${encodeURIComponent(JSON.stringify(generateAnnotation(resultingGeoreferencedMaps[0])))}`
    // )
    // console.log(
    //   resultingGeoreferencedMaps.map((georeferencedMap) => georeferencedMap.gcps).flat(1)
    // )
    expect(resultingGeoreferencedMaps[0].gcps.length).to.equal(3)
    expectToBeCloseToArray(
      resultingGeoreferencedMaps[0].gcps[0].geo,
      [4.97032167771464, 52.352531044771375]
    )
  })
  test(`should have an option to evaluate attachment source control points`, () => {
    const attachedtransformation = AttachedTransformation.fromGeoreferencedMaps(
      [
        georeferencedMap0,
        georeferencedMap1,
        georeferencedMap2,
        georeferencedMap3
      ],
      rcps11,
      {
        transformationType: 'polynomial',
        evaluateAttachmentScps: false
      }
    )
    const resultingGeoreferencedMaps =
      attachedtransformation.toGeoreferencedMaps()
    expect(resultingGeoreferencedMaps[0].gcps.length).to.equal(3)
    expectToBeCloseToArray(
      resultingGeoreferencedMaps[0].gcps[0].geo,
      [4.9405887, 52.3579862]
    )
  })
})
