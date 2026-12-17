import { expect, test } from 'vitest'
import annotation from '../../../packages/annotation/examples/annotation.example.json'
import {
  conflictReview,
  importAction,
  parseImportMaps,
  reviewAfterImport,
  reviewStatus,
  summarizeReviews,
  type ImageReview,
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

const image = {
  imageId: submitted,
  imageUri: 'https://iiif.example/image',
  maps: parseImportMaps(annotation),
  exceedsSaveLimit: false
}

test('flags existing maps even when the upload has the same number of maps', () => {
  const existing = { existingMapCount: image.maps.length }
  expect(reviewStatus(image, { existing })).toBe('Conflict')
  expect(reviewStatus(image, { existing: { existingMapCount: 0 } })).toBe(
    'Ready'
  )
  expect(reviewStatus(image)).toBe('Not checked')
})

test('distinguishes unresolved checks from conflicts and completed uploads', () => {
  const images = [
    'conflict',
    'missing',
    'error',
    'large',
    'queued',
    'saved'
  ].map((imageId) => ({
    ...image,
    imageId,
    exceedsSaveLimit: imageId === 'large'
  }))
  const reviews = new Map<string, ImageReview>([
    ['conflict', { existing: { existingMapCount: 2 } }],
    ['error', { reviewFailed: true }],
    ['queued', { queued: true }],
    [
      'saved',
      {
        imported: {
          status: 'imported',
          imageId: 'saved',
          canonicalImageId: canonical,
          mapIds: saved.mapIds
        }
      }
    ]
  ])
  expect(summarizeReviews(images, reviews)).toEqual({
    conflicts: [images[0]],
    unchecked: 1,
    problems: 2
  })
  expect(reviewStatus(image, reviews.get('error'))).toBe('Check failed')
  expect(reviewStatus(images[3])).toBe('Too large')
})

test('records the actual skipped count and retains the previous count across retries', () => {
  const review = conflictReview({ existing: { existingMapCount: 0 } }, 3)
  expect(review).toEqual({
    existing: { existingMapCount: 3 },
    previousMapCount: 0,
    skipped: true
  })
  expect(conflictReview(review, 3)).toEqual(review)
  expect(conflictReview(review, 4).previousMapCount).toBe(3)
  expect(conflictReview(undefined, 2).previousMapCount).toBeUndefined()
})

test('a failed replacement clears the skipped status and keeps the conflict for retry', () => {
  const skipped = conflictReview({ existing: { existingMapCount: 1 } }, 2)
  const failed = reviewAfterImport(skipped, {
    imageId: image.imageId,
    status: 'failed'
  })

  expect(failed.skipped).toBeFalsy()
  expect(reviewStatus(image, failed)).toBe('Upload failed')
  expect(failed.existing?.existingMapCount).toBe(2)
  expect(failed.previousMapCount).toBe(1)
})

test('a failed replacement keeps the known conflict visible', () => {
  const failed = { existing: { existingMapCount: 1 }, importFailed: true }
  expect(reviewStatus(image, failed)).toBe('Upload failed')
  expect(summarizeReviews([image], new Map([[image.imageId, failed]]))).toEqual(
    {
      conflicts: [image],
      unchecked: 0,
      problems: 1
    }
  )
})

test('offers replacement only when all remaining work is a known conflict', () => {
  const overview = { conflicts: [image], problems: 0, unchecked: 0 }
  expect(importAction(1, 0, overview, false)).toBe('replace')
  expect(importAction(1, 1, overview, false)).toBe('upload-new')
  expect(importAction(2, 0, overview, false)).toBe('upload-new')
  expect(importAction(2, 0, overview, true)).toBe('upload-and-replace')
})

test('never suggests replacement for unchecked images or a clean upload', () => {
  const overview = { conflicts: [], problems: 0, unchecked: 0 }
  expect(importAction(2, 0, overview, true)).toBe('upload')
  expect(importAction(0, 3, overview, false)).toBe('upload')
  expect(importAction(2, 0, { ...overview, unchecked: 1 }, true)).toBe(
    'upload-new'
  )
})
