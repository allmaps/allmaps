import {
  and,
  asc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNotNull,
  notExists,
  sql
} from 'drizzle-orm'
import { schema, type DbOrTx } from '@allmaps/db'

import type { ThumbnailMetadata } from '../types.js'

const { images, maps, canvasesToImages, manifestsToCanvases, derivedMetadata } =
  schema

export const thumbnailProcessorVersion = 1

export function currentThumbnailMetadata(
  db: DbOrTx,
  image: Pick<typeof images, 'id' | 'checksum'>
) {
  const query = db
    .select({ value: derivedMetadata.value })
    .from(derivedMetadata)
    .where(
      and(
        eq(derivedMetadata.imageId, image.id),
        eq(derivedMetadata.kind, 'thumbnails'),
        eq(derivedMetadata.sourceChecksum, image.checksum),
        gte(derivedMetadata.processorVersion, thumbnailProcessorVersion)
      )
    )
  return sql<ThumbnailMetadata | null>`${query}`
}

export function thumbnailEligible(db: DbOrTx) {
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
    isNotNull(images.data),
    notExists(currentThumbnailMetadata(db, images)),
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
  { after, limit = 100 }: { after?: string; limit?: number } = {}
) {
  const inResource =
    type === 'image'
      ? eq(images.id, id)
      : inArray(images.id, imagesInManifest(db, id))
  return db
    .select({ id: images.id })
    .from(images)
    .where(
      and(
        inResource,
        thumbnailEligible(db),
        after ? gt(images.id, after) : undefined
      )
    )
    .orderBy(asc(images.id))
    .limit(limit)
}
