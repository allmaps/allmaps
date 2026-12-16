import { parseAnnotation, validateGeoreferencedMap } from '@allmaps/annotation'
import { generateChecksum, generateId } from '@allmaps/id'
import { z, ZodError } from 'zod'

import type { GeoreferencedMap } from '@allmaps/annotation'

const mapImportFileLimitMiB = 25

export const MAP_IMPORT_FILE_LIMIT = mapImportFileLimitMiB * 1024 * 1024
export const MAP_IMPORT_FILE_LIMIT_LABEL = `${mapImportFileLimitMiB} MiB`
export const MAP_IMPORT_PAGE_SIZE = 25
export const MAP_IMPORT_BATCH_SIZE = 12
// The existing Live API JSON parser limits each save request to 100 KiB.
export const MAP_IMPORT_SAVE_REQUEST_LIMIT = 100 * 1024

export type MapImportImage = {
  imageId: string
  imageUri: string
  maps: GeoreferencedMap[]
  exceedsSaveLimit: boolean
}

export type ExistingMaps = {
  existingMapCount: number
}

export type MapImportResult = { imageId: string } & (
  | {
      status: 'imported'
      canonicalImageId: string
      mapIds: string[]
      manifestProcessingWarning?: string
    }
  | { status: 'queued' }
  | ({ status: 'conflict' } & ExistingMaps)
  | { status: 'failed' }
)

export type ImageReview = {
  existing?: ExistingMaps
  reviewFailed?: boolean
  previousMapCount?: number
  skipped?: boolean
  importFailed?: boolean
  queued?: boolean
  imported?: Extract<MapImportResult, { status: 'imported' }>
}

export function reviewStatus(image: MapImportImage, review?: ImageReview) {
  if (image.exceedsSaveLimit) return 'Too large'
  if (review?.imported) return 'Imported'
  if (review?.queued) return 'Queued'
  if (review?.importFailed) return 'Upload failed'
  if (review?.reviewFailed) return 'Check failed'
  if (!review?.existing) return 'Not checked'
  if (review.existing.existingMapCount) return 'Conflict'
  return 'Ready'
}

export function summarizeReviews(
  images: MapImportImage[],
  reviews: ReadonlyMap<string, ImageReview>
) {
  const conflicts: MapImportImage[] = []
  let problems = 0
  let unchecked = 0
  for (const image of images) {
    const review = reviews.get(image.imageId)
    if (review?.existing?.existingMapCount) conflicts.push(image)
    if (image.exceedsSaveLimit || review?.reviewFailed || review?.importFailed)
      problems++
    else if (reviewStatus(image, review) === 'Not checked') unchecked++
  }
  return { conflicts, problems, unchecked }
}

export function importAction(
  remainingImages: number,
  remainingIiif: number,
  overview: ReturnType<typeof summarizeReviews>,
  replaceExisting: boolean
) {
  const count = overview.conflicts.length
  if (
    count &&
    count === remainingImages &&
    !remainingIiif &&
    !overview.problems
  )
    return 'replace'
  if (count && replaceExisting) return 'upload-and-replace'
  if (count || overview.unchecked) return 'upload-new'
  return 'upload'
}

export function reviewAfterImport(
  review: ImageReview | undefined,
  outcome: MapImportResult
): ImageReview {
  if (outcome.status === 'queued') return { queued: true }
  if (outcome.status === 'imported') return { imported: outcome }
  if (outcome.status === 'conflict')
    return conflictReview(review, outcome.existingMapCount)
  return { ...review, skipped: false, importFailed: true }
}

export function conflictReview(
  review: ImageReview | undefined,
  existingMapCount: number
): ImageReview {
  const previous = review?.existing?.existingMapCount
  return {
    existing: { existingMapCount },
    skipped: true,
    previousMapCount:
      previous !== existingMapCount ? previous : review?.previousMapCount
  }
}

const savedImageSchema = z.object({
  imageId: z.string().regex(/^[0-9a-f]{16}$/),
  manifestProcessingWarning: z.string().optional(),
  mapIds: z.array(z.string().min(1)).nonempty()
})

export function importedImageResult(imageId: string, response: unknown) {
  if (response === undefined) return { status: 'queued' as const, imageId }
  // Also accept the synchronous response during rollout.
  // The Console submits one image per request. Live may canonicalize its ID.
  const [saved] = z.tuple([savedImageSchema]).parse(response)
  return {
    status: 'imported' as const,
    imageId,
    canonicalImageId: saved.imageId,
    manifestProcessingWarning: saved.manifestProcessingWarning,
    mapIds: saved.mapIds
  }
}

export function importedImageViewerUrl(
  viewerBaseUrl: string,
  annotationsBaseUrl: string,
  canonicalImageId: string
) {
  const annotationUrl = new URL(
    'images/' + canonicalImageId,
    annotationsBaseUrl.replace(/\/+$/, '') + '/'
  )
  const viewer = new URL(viewerBaseUrl.replace(/\/+$/, '') + '/')
  viewer.searchParams.set('url', annotationUrl.href)
  return viewer.href
}

export function parseImportMaps(annotation: unknown) {
  let maps: GeoreferencedMap[]
  try {
    const parsed = parseAnnotation(annotation)
    const validated = validateGeoreferencedMap(parsed)
    maps = Array.isArray(validated) ? validated : [validated]
  } catch (cause) {
    const issue = cause instanceof ZodError ? cause.issues[0] : undefined
    const path = issue?.path.join('.')
    if (issue && path) {
      throw new Error(
        `Invalid Georeference Annotation at ${path}. ${issue.message}`,
        { cause }
      )
    }
    throw new Error('This file contains no valid Georeference Annotations', {
      cause
    })
  }
  if (!maps.length) throw new Error('This file contains no maps')

  return maps
}

export async function groupImportMaps(
  maps: GeoreferencedMap[],
  signal: AbortSignal
): Promise<MapImportImage[]> {
  const mapsByImage = new Map<string, Map<string, GeoreferencedMap>>()
  for (const map of maps) {
    signal.throwIfAborted()
    const imageUri = map.resource.id
    const imageMaps = mapsByImage.get(imageUri) ?? new Map()
    // Match the save endpoint, which derives IDs from content and ignores input IDs.
    const mapId = await generateChecksum({ ...map, id: undefined })
    imageMaps.set(mapId, map)
    mapsByImage.set(imageUri, imageMaps)
  }

  return Promise.all(
    [...mapsByImage].map(async ([imageUri, imageMaps]) => {
      const maps = [...imageMaps.values()]
      return {
        imageId: await generateId(imageUri),
        imageUri,
        maps,
        exceedsSaveLimit:
          new TextEncoder().encode(JSON.stringify(maps)).length >
          MAP_IMPORT_SAVE_REQUEST_LIMIT
      }
    })
  )
}
