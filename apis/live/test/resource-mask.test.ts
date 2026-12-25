import assert from 'node:assert/strict'
import { test } from 'node:test'

import { resourceMaskToWkt } from '../src/shared/resource-mask.ts'

test('PostGIS receives one closing vertex for open and closed masks', () => {
  const mask: [number, number][] = [
    [0, 0],
    [1, 0],
    [1, 1]
  ]
  const closed: [number, number][] = [...mask, [0, 0]]
  const expected = 'POLYGON((0 0,1 0,1 1,0 0))'

  assert.equal(resourceMaskToWkt(mask), expected)
  assert.equal(resourceMaskToWkt(closed), expected)
  assert.equal(mask.length, 3)
  assert.equal(closed.length, 4)
})

test('two vertices plus a closing point cannot form a polygon', () => {
  assert.equal(
    resourceMaskToWkt([
      [0, 0],
      [1, 0],
      [0, 0]
    ]),
    null
  )
})
