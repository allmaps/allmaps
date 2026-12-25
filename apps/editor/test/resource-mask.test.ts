import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Point } from '../src/lib/types/maps.js'

const { openResourceMask, resourceMaskDifference } = (await import(
  new URL('../src/lib/shared/resource-mask.ts', import.meta.url).href
)) as typeof import('../src/lib/shared/resource-mask.js')

const a: Point = [0, 0]
const b: Point = [100, 0]
const c: Point = [100, 100]
const d: Point = [0, 100]
const x: Point = [50, 10]
const square = [a, b, c, d]
const closed = [...square, [...a] as Point]

test('opening a closed mask leaves the stored vertices untouched', () => {
  assert.deepEqual(openResourceMask(closed), square)
  assert.deepEqual(closed, [a, b, c, d, a])
  assert.deepEqual(openResourceMask([...closed, a]), square)
  assert.deepEqual(openResourceMask([a, b, b, c, a]), [a, b, b, c])
  assert.deepEqual(openResourceMask([a, b, a]), [a, b])
})

for (const { operation, edited, point } of [
  { operation: 'replace', edited: [a, x, c, d], point: x },
  { operation: 'insert', edited: [a, x, b, c, d], point: x },
  { operation: 'remove', edited: [a, c, d], point: b }
]) {
  test(`${operation} saves a closed mask as one unclosed replacement`, () => {
    const mask = openResourceMask([...edited, a])
    assert.deepEqual(resourceMaskDifference(closed, mask), {
      operation: 'replaceMask',
      resourceMask: edited
    })
    assert.deepEqual(resourceMaskDifference(square, mask), {
      operation,
      index: 1,
      point
    })
  })
}

test('moving the first vertex does not leave the old closing vertex behind', () => {
  const edited = openResourceMask([x, b, c, d, x])
  assert.deepEqual(resourceMaskDifference(closed, edited), {
    operation: 'replaceMask',
    resourceMask: [x, b, c, d]
  })
  assert.equal(resourceMaskDifference(edited, edited), undefined)
})
