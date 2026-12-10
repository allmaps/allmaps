import { refreshMapColorInputs } from './queries/map-processes.js'
import { eq, isNotNull, sql } from 'drizzle-orm'
import { schema, type Db, type DbOrTx } from '@allmaps/db'
import { generateIiifChecksum, Image } from '@allmaps/iiif-parser'
import {
  missingThumbnails,
  thumbnailProcessorVersion
} from './queries/thumbnails.js'
import {
  thumbnailSource,
  type ThumbnailInput,
  type JpegDecoder
} from './thumbnail-source.js'

export { thumbnailSource, type ThumbnailInput }

export const thumbnailSizes = [256, 512, 1024] as const
export const thumbnailQuality = 82

export type ThumbnailEncoder = (input: ThumbnailInput) => Promise<
  {
    size: number
    width: number
    height: number
    bytes: Uint8Array<ArrayBuffer>
  }[]
>

type ThumbnailCodecs = {
  decodeJpeg: JpegDecoder
  encodeThumbnails: ThumbnailEncoder
}

export type ThumbnailBucket = {
  put(
    key: string,
    bytes: Uint8Array<ArrayBuffer>,
    options: {
      httpMetadata: { contentType: string; cacheControl: string }
    }
  ): Promise<unknown>
}

export function publishThumbnails(
  db: Db,
  bucket: ThumbnailBucket,
  codecs: ThumbnailCodecs,
  imageId: string
) {
  return db.transaction(async (tx) => {
    // Serialize only thumbnail workers for this image. Edits can still commit during rendering.
    await tx.execute(
      sql`select pg_advisory_xact_lock(5231, hashtext(${imageId}))`
    )
    return renderThumbnails(tx, bucket, codecs, imageId)
  })
}

export async function renderThumbnails(
  db: DbOrTx,
  bucket: ThumbnailBucket,
  codecs: ThumbnailCodecs,
  imageId: string
) {
  if (!(await missingThumbnails(db, 'image', imageId)).length) return
  const source = await db.query.images.findFirst({
    where: { id: imageId },
    columns: { data: true, checksum: true }
  })
  if (!source?.data) return
  const thumbnail = await thumbnailSource(
    Image.parse(source.data),
    codecs.decodeJpeg
  )
  const thumbnails = await codecs
    .encodeThumbnails(thumbnail.input)
    .catch((cause) => {
      throw new Error(
        'Could not generate thumbnails from ' + thumbnail.source,
        {
          cause
        }
      )
    })

  // Fetch and encode before taking the lock so slow IIIF servers don't block edits.
  const { images, derivedMetadata } = schema
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ checksum: images.checksum })
      .from(images)
      .where(eq(images.id, imageId))
      .for('update')
    if (!current || !(await missingThumbnails(tx, 'image', imageId)).length)
      return
    if (source.checksum !== current.checksum)
      throw new Error('Image changed while rendering thumbnails')
    for (const { size, bytes } of thumbnails) {
      await bucket.put(`${imageId}/${size}.webp`, bytes, {
        httpMetadata: {
          contentType: 'image/webp',
          cacheControl: 'public, max-age=3600'
        }
      })
    }
    const sourceChecksum =
      source.checksum ?? (await generateIiifChecksum('image', source.data))
    if (source.checksum === null) {
      await tx
        .update(images)
        .set({ checksum: sourceChecksum })
        .where(eq(images.id, imageId))
    }
    const result = {
      sourceChecksum,
      processorVersion: thumbnailProcessorVersion,
      computedAt: new Date(),
      value: {
        sizes: thumbnails.map(({ size, width, height }) => ({
          size,
          width,
          height
        }))
      }
    }
    await tx
      .insert(derivedMetadata)
      .values({ imageId, kind: 'thumbnails', ...result })
      .onConflictDoUpdate({
        target: [derivedMetadata.imageId, derivedMetadata.kind],
        targetWhere: isNotNull(derivedMetadata.imageId),
        set: result
      })
    await refreshMapColorInputs(tx, imageId)
  })
}
