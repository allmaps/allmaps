import { expect } from 'vitest'

declare module 'vitest' {
  interface Assertion {
    toRoughlyEqual(expected: unknown, precision: number): void
    toRoughlyEqualText(expected: string, tolerance: number): void
  }

  interface AsymmetricMatchersContaining {
    toRoughlyEqual(expected: unknown, precision: number): void
    toRoughlyEqualText(expected: string, tolerance: number): void
  }
}

function deepEqualWithPrecision(
  actual: unknown,
  expected: unknown,
  precision: number,
  path: string = 'root'
): {
  pass: boolean
  failPath?: string
  actualValue?: unknown
  expectedValue?: unknown
} {
  // Handle null/undefined
  if (actual === expected) {
    return { pass: true }
  }

  if (actual == null || expected == null) {
    return {
      pass: false,
      failPath: path,
      actualValue: actual,
      expectedValue: expected
    }
  }

  // Handle numbers with precision
  if (typeof actual === 'number' && typeof expected === 'number') {
    const diff = Math.abs(actual - expected)
    // Use precision as the threshold directly
    const pass = diff <= precision

    if (!pass) {
      return {
        pass: false,
        failPath: path,
        actualValue: actual,
        expectedValue: expected
      }
    }
    return { pass: true }
  }

  // Handle arrays
  if (Array.isArray(actual) && Array.isArray(expected)) {
    if (actual.length !== expected.length) {
      return {
        pass: false,
        failPath: `${path}.length`,
        actualValue: actual.length,
        expectedValue: expected.length
      }
    }

    for (let i = 0; i < actual.length; i++) {
      const result = deepEqualWithPrecision(
        actual[i],
        expected[i],
        precision,
        `${path}[${i}]`
      )
      if (!result.pass) {
        return result
      }
    }
    return { pass: true }
  }

  // Handle objects
  if (typeof actual === 'object' && typeof expected === 'object') {
    const actualKeys = Object.keys(actual)
    const expectedKeys = Object.keys(expected)

    if (actualKeys.length !== expectedKeys.length) {
      return {
        pass: false,
        failPath: `${path} (key count)`,
        actualValue: actualKeys.length,
        expectedValue: expectedKeys.length
      }
    }

    for (const key of actualKeys) {
      if (!(key in expected)) {
        return {
          pass: false,
          failPath: `${path}.${key}`,
          actualValue: 'missing in expected',
          expectedValue: undefined
        }
      }

      const result = deepEqualWithPrecision(
        actual[key],
        expected[key],
        precision,
        `${path}.${key}`
      )
      if (!result.pass) {
        return result
      }
    }
    return { pass: true }
  }

  // Default equality for other types
  const pass = actual === expected
  return pass
    ? { pass: true }
    : {
        pass: false,
        failPath: path,
        actualValue: actual,
        expectedValue: expected
      }
}

export const geographicTolerance = 1e-8
export const resourceTolerance = 1e-6

function toRoughlyEqual(
  received: unknown,
  expected: unknown,
  precision: number
) {
  const result = deepEqualWithPrecision(received, expected, precision)

  if (!result.pass) {
    const diff =
      typeof result.actualValue === 'number' &&
      typeof result.expectedValue === 'number'
        ? Math.abs(result.actualValue - result.expectedValue)
        : 'N/A'

    return {
      pass: false,
      message: () =>
        `Expected values to roughly equal (precision: ${precision})\n\n` +
        `Path: ${result.failPath}\n` +
        `Expected: ${result.expectedValue}\n` +
        `Received: ${result.actualValue}\n` +
        `Diff: ${diff}\n`
    }
  }

  return {
    pass: true,
    message: () => ''
  }
}

// Capturing the numbers keeps every intervening character, including whitespace.
function splitNumericText(text: string) {
  const numberPattern =
    /(?<![\w.])([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)(?![\w.])/

  return text.split(numberPattern).map((part, index) => {
    if (index % 2 === 0) return part
    const value = Number(part)
    return Number.isFinite(value) ? value : part
  })
}

expect.extend({
  toRoughlyEqual,
  toRoughlyEqualText(received: string, expected: string, tolerance: number) {
    return toRoughlyEqual(
      splitNumericText(received),
      splitNumericText(expected),
      tolerance
    )
  }
})
