import { afterEach, expect, it, vi } from 'vitest'

import {
  copyMapAnnotationUrl,
  getMapAnnotationUrl
} from '../src/lib/shared/map-actions.js'

vi.mock('$env/dynamic/public', () => ({
  env: { PUBLIC_ANNOTATIONS_BASE_URL: 'https://dev.annotations.allmaps.org' }
}))

const path = 'maps/853de8684bcadb24'
const devUrl = `https://dev.annotations.allmaps.org/${path}`

afterEach(() => vi.unstubAllGlobals())

it.each([
  [devUrl, devUrl],
  [path, devUrl],
  [`/${path}`, devUrl],
  [`${path}@1234abcd.json`, `${devUrl}@1234abcd.json`],
  ...[
    `https://annotations.allmaps.org/${path}`,
    `https://archive.example.org/collection/${path}@1234abcd.json`
  ].map((url) => [url, url])
])('resolves %s to the annotation it identifies', (id, expected) => {
  expect(getMapAnnotationUrl(id)).toBe(expected)
})

it('only offers links for addressable, non-embedded annotations', () => {
  expect(getMapAnnotationUrl(devUrl, true)).toBeUndefined()
  expect(getMapAnnotationUrl(undefined)).toBeUndefined()
  expect(getMapAnnotationUrl('missing')).toBeUndefined()
})

it('copies the same dev annotation URL that the menu opens', async () => {
  const writeText = vi.fn()
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  await copyMapAnnotationUrl(devUrl)
  expect(writeText).toHaveBeenCalledWith(devUrl)
})
