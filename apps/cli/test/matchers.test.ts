import { describe, expect, test } from 'vitest'

describe('toRoughlyEqualText', () => {
  test('compares signed numbers by distance across rounding boundaries', () => {
    expect('points="-1.004999,2e-7"').toRoughlyEqualText(
      'points="-1.005001,0"',
      1e-5
    )
  })

  test('rejects a single coordinate outside the tolerance', () => {
    expect('1 2.00001').not.toRoughlyEqualText('1 2', 1e-6)
  })

  test('keeps command text, separators and coordinate counts exact', () => {
    expect('-gcp 1 2').not.toRoughlyEqualText('-other 1 2', 1e-6)
    expect('1,2').not.toRoughlyEqualText('1 2', 1e-6)
    expect('1 2').not.toRoughlyEqualText('1 2 3', 1e-6)
  })
})
