import {
  and,
  asc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  not,
  notExists,
  or,
  sql,
  type SQL
} from 'drizzle-orm'
import { schema, type DbOrTx } from '@allmaps/db'
import {
  getMetadataProcessors,
  type MetadataProcessor,
  type ResourceType
} from '@allmaps/iiif-inspector'
import type { MetadataTask } from '../processing.js'

const {
  images,
  manifests,
  manifestsToCanvases,
  canvasesToImages,
  derivedMetadata,
  maps
} = schema

export function sourceRecentlyVerified(
  source: typeof images | typeof manifests
) {
  return gt(source.updatedAt, sql`now() - interval '30 days'`)
}

function missingProcessorResult(
  db: DbOrTx,
  target: ResourceType,
  processor: MetadataProcessor
) {
  const source = target === 'image' ? images : manifests
  const currentVersion = and(
    eq(derivedMetadata.kind, processor.kind),
    eq(derivedMetadata.processorVersion, processor.version),
    eq(derivedMetadata.sourceChecksum, source.checksum)
  )
  const results = db
    .select({ kind: derivedMetadata.kind })
    .from(derivedMetadata)
  if (target === 'canvas') {
    // A manifest needs work if any linked canvas is missing its own result.
    const canvasResult = results.where(
      and(
        eq(derivedMetadata.manifestId, manifestsToCanvases.manifestId),
        eq(derivedMetadata.canvasId, manifestsToCanvases.canvasId),
        currentVersion
      )
    )
    return exists(
      db
        .select({ id: manifestsToCanvases.canvasId })
        .from(manifestsToCanvases)
        .where(
          and(
            eq(manifestsToCanvases.manifestId, manifests.id),
            notExists(canvasResult)
          )
        )
    )
  }
  const owner =
    target === 'image'
      ? eq(derivedMetadata.imageId, images.id)
      : and(
          eq(derivedMetadata.manifestId, manifests.id),
          isNull(derivedMetadata.canvasId)
        )
  return notExists(results.where(and(owner, currentVersion)))
}

// An absent condition means there is no applicable processor, even for a forced backfill.
export function missingMetadata(
  db: DbOrTx,
  sourceType: 'manifest' | 'image',
  options: Pick<MetadataTask, 'kind' | 'target'> = {}
) {
  const targets: ResourceType[] =
    sourceType === 'image' ? ['image'] : ['manifest', 'canvas']
  const conditions: SQL[] = []
  for (const target of targets) {
    if (options.target && target !== options.target) continue
    for (const processor of getMetadataProcessors(target)) {
      if (!options.kind || processor.kind === options.kind)
        conditions.push(missingProcessorResult(db, target, processor))
    }
  }
  return or(...conditions)
}

export async function missingManifestMetadataForImage(
  db: DbOrTx,
  imageId: string
) {
  const missing = missingMetadata(db, 'manifest')
  if (!missing) return []
  const sources = await db
    .selectDistinct({ id: manifests.id, checksum: manifests.checksum })
    .from(manifests)
    .innerJoin(
      manifestsToCanvases,
      eq(manifestsToCanvases.manifestId, manifests.id)
    )
    .innerJoin(
      canvasesToImages,
      eq(canvasesToImages.canvasId, manifestsToCanvases.canvasId)
    )
    .where(
      and(
        eq(canvasesToImages.imageId, imageId),
        isNotNull(manifests.data),
        isNotNull(manifests.checksum),
        missing
      )
    )
  return sources.map((source): MetadataTask => ({
    type: 'metadata',
    resourceType: 'manifest',
    resourceId: source.id,
    sourceChecksum: source.checksum ?? undefined
  }))
}

export function thumbnailEligible(db: DbOrTx, force = false) {
  const georeferencedMaps = db
    .select({ id: maps.id })
    .from(maps)
    .where(
      and(
        eq(maps.imageId, images.id),
        eq(maps.latest, true),
        eq(maps.archived, false),
        isNotNull(maps.geoMask)
      )
    )
  return and(
    eq(images.archived, false),
    force ? undefined : isNull(images.thumbnailUpdatedAt),
    exists(georeferencedMaps)
  )
}

function imagesInManifest(db: DbOrTx, manifestId: string) {
  return db
    .select({ id: canvasesToImages.imageId })
    .from(manifestsToCanvases)
    .innerJoin(
      canvasesToImages,
      eq(canvasesToImages.canvasId, manifestsToCanvases.canvasId)
    )
    .where(eq(manifestsToCanvases.manifestId, manifestId))
}

export function missingThumbnails(
  db: DbOrTx,
  type: 'image' | 'manifest',
  id: string,
  {
    force = false,
    after,
    limit = 100
  }: { force?: boolean; after?: string; limit?: number } = {}
) {
  const inResource =
    type === 'image'
      ? eq(images.id, id)
      : inArray(images.id, imagesInManifest(db, id))
  return db
    .select({ id: images.id, checksum: images.checksum })
    .from(images)
    .where(
      and(
        inResource,
        thumbnailEligible(db, force),
        after ? gt(images.id, after) : undefined
      )
    )
    .orderBy(asc(images.id))
    .limit(limit)
}

export async function resourceCurrent(
  db: DbOrTx,
  type: 'image' | 'manifest',
  id: string,
  checksum: string,
  thumbnailsEnabled = true
) {
  const source = type === 'image' ? images : manifests
  const missing = missingMetadata(db, type)
  const [currentSource] = await db
    .select({ id: source.id })
    .from(source)
    .where(
      and(
        eq(source.id, id),
        eq(source.checksum, checksum),
        sourceRecentlyVerified(source),
        missing ? not(missing) : undefined
      )
    )
  if (!currentSource) return false
  if (!thumbnailsEnabled) return true
  const thumbnails = await missingThumbnails(db, type, id, { limit: 1 })
  return thumbnails.length === 0
}
