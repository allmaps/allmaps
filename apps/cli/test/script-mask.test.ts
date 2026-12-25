import { expect, test } from 'vitest'
import { parseAnnotation } from '@allmaps/annotation'

import { execString } from './lib/exec.js'
import { readFileJson } from './lib/fs.js'

test('GeoTIFF cutlines are identical for open and closed resource masks', () => {
  const [map] = parseAnnotation(
    readFileJson('input/annotations/c969e4bba21381cf.json')
  )
  const closed = {
    ...map,
    resourceMask: [...map.resourceMask, map.resourceMask[0]]
  }
  const command = 'script geotiff -t thinPlateSpline'
  const openScript = execString(command, JSON.stringify(map))
  const closedScript = execString(command, JSON.stringify(closed))

  expect(closedScript).toEqual(openScript)
})
