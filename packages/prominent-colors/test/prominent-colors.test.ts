import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectProminentColors } from '../src/index.ts'

type Rgb = [number, number, number]

function detectSamples(samples: Rgb[]) {
  // The detector samples every other pixel in each direction.
  const width = 2 * samples.length
  const data = new Uint8ClampedArray(width * 4)
  samples.forEach((rgb, i) => data.set([...rgb, 255], i * 8))
  return detectProminentColors({ width, height: 1, data }, [width, 1])
}

// Expected colors and shares come from the original 515-bin neighborhood sum.
test('groups shades across rows and reports their shares of all samples', () => {
  const colors = detectSamples([
    [165, 141, 96],
    [170, 145, 98],
    [175, 150, 99],
    [150, 147, 98],
    [192, 157, 110],
    [200, 164, 116],
    [16, 80, 170],
    [21, 83, 170],
    [0, 255, 0]
  ])
  assert.deepEqual(colors, [
    { rgb: [175, 151, 103], share: 6 / 9 },
    { rgb: [19, 82, 170], share: 2 / 9 }
  ])
})

test('excludes the winning group before ranking overlapping neighborhoods', () => {
  const grays = [24, 40, 47, 51, 55, 60, 65, 75, 84, 89, 95, 101, 110, 115]
  assert.deepEqual(detectSamples(grays.map((v) => [v, v, v])), [
    { rgb: [75, 75, 75], share: 9 / 14 },
    { rgb: [37, 37, 37], share: 3 / 14 }
  ])
})

test('breaks ties at the lightness bounds independently of insertion order', () => {
  const colors = detectSamples([
    [255, 255, 255],
    [2, 2, 2],
    [253, 254, 255],
    [0, 0, 0],
    [0, 255, 0]
  ])
  assert.deepEqual(colors, [
    { rgb: [1, 1, 1], share: 2 / 5 },
    { rgb: [254, 255, 255], share: 2 / 5 }
  ])
})
