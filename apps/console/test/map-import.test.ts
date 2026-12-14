import { expect, test } from 'vitest'
import {
  importedImageResult,
  importedImageViewerUrl
} from '../src/lib/map-import.js'

const submitted = '4a37519826322c92'
const canonical = '523779456a102182'
const saved = { imageId: canonical, mapIds: ['6a2e6637bec1879d'] }

test('records success on the submitted row with the saved image ID for Viewer', () => {
  const result = importedImageResult(submitted, [saved])
  expect(result).toEqual({
    status: 'imported',
    imageId: submitted,
    canonicalImageId: canonical,
    mapIds: saved.mapIds
  })
  const link = importedImageViewerUrl(
    'https://viewer.example',
    'https://annotations.example',
    saved.imageId
  )
  expect(new URL(link).searchParams.get('url')).toBe(
    'https://annotations.example/images/' + canonical
  )
})

test.each(
  [[], [saved, saved], [{ ...saved, mapIds: [] }], [{}]].map((response) => ({
    response
  }))
)(
  'rejects an ambiguous or incomplete save response: $response',
  ({ response }) => {
    expect(() => importedImageResult(submitted, response)).toThrow()
  }
)

test('keeps saved IDs when the manifest queue is unavailable', () => {
  const manifestProcessingWarning =
    'Maps saved, but manifest processing could not be queued.'
  expect(
    importedImageResult(submitted, [{ ...saved, manifestProcessingWarning }])
  ).toMatchObject({
    status: 'imported',
    canonicalImageId: canonical,
    manifestProcessingWarning
  })
})

test('marks an empty acceptance response as queued', () => {
  expect(importedImageResult(submitted, undefined)).toEqual({
    imageId: submitted,
    status: 'queued'
  })
})
