import { eq, desc, inArray } from 'drizzle-orm'

import { schema } from '@allmaps/db'
import { ResponseError } from '../shared/errors.js'
import { makeMapUrl, makeImageUrl } from '../shared/urls.js'
import { canonicalImageIdSql } from './image-aliases.js'

import type { Db } from '@allmaps/db'

export async function queryChecksums(
  annotationsBaseUrl: string,
  db: Db,
  mapId: string
) {
  const rows = await db
    .select({
      id: schema.maps.id,
      imageId: schema.maps.imageId,
      checksum: schema.maps.checksum,
      imageChecksum: schema.maps.imageChecksum,
      createdAt: schema.maps.createdAt,
      updatedAt: schema.maps.updatedAt
    })
    .from(schema.maps)
    .where(eq(schema.maps.id, mapId))
    .orderBy(desc(schema.maps.updatedAt))

  if (rows.length === 0) {
    throw new Error(`Map not found: ${mapId}`)
  }

  return rows.map((row) => ({
    version: makeMapUrl(annotationsBaseUrl, row.id, row.checksum),
    image: makeImageUrl(annotationsBaseUrl, row.imageId, row.imageChecksum),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }))
}

export async function queryImageChecksums(
  annotationsBaseUrl: string,
  db: Db,
  imageId: string
) {
  const { images, imageAliases, maps } = schema
  // Keep alias resolution and history on the same snapshot during an image move.
  // Before alias registration, a legacy image's own ID holds its history.
  const canonical = db.$with('canonical_image').as(
    db
      .select({ id: images.id })
      .from(images)
      .where(eq(images.id, canonicalImageIdSql(imageId)))
  )
  const memberIds = db
    .select({ id: canonical.id })
    .from(canonical)
    .union(
      db
        .select({ id: imageAliases.imageId })
        .from(imageAliases)
        .innerJoin(canonical, eq(imageAliases.canonicalImageId, canonical.id))
    )
  const rows = await db
    .with(canonical)
    .selectDistinct({
      history: {
        imageId: maps.imageId,
        imageChecksum: maps.imageChecksum,
        createdAt: maps.createdAt,
        updatedAt: maps.updatedAt
      }
    })
    .from(canonical)
    .leftJoin(maps, inArray(maps.imageId, memberIds))
    .orderBy(desc(maps.updatedAt))

  if (rows.length === 0) {
    throw new ResponseError(`Image not found: ${imageId}`, 404)
  }

  return rows.flatMap(({ history }) => {
    if (!history) return []

    return {
      version: makeImageUrl(
        annotationsBaseUrl,
        history.imageId,
        history.imageChecksum
      ),
      createdAt: history.createdAt,
      updatedAt: history.updatedAt
    }
  })
}
