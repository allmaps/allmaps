import { eq, sql } from 'drizzle-orm'
import { schema, type Db, type DbOrTx } from '@allmaps/db'
import { Image } from '@allmaps/iiif-parser'
import { missingThumbnails } from '@allmaps/api-shared/db'
import { thumbnailSource } from './thumbnail-source.js'

type ThumbnailBindings = {
  IMAGES: ImagesBinding
  THUMBNAILS: Pick<R2Bucket, 'put'>
}

export function publishThumbnails(
  db: Db,
  env: ThumbnailBindings,
  imageId: string
) {
  return db.transaction(async (tx) => {
    // Serialize only thumbnail workers for this image. Edits can still commit during rendering.
    await tx.execute(
      sql`select pg_advisory_xact_lock(5231, hashtext(${imageId}))`
    )
    return renderThumbnails(tx, env, imageId)
  })
}

export async function renderThumbnails(
  db: DbOrTx,
  env: ThumbnailBindings,
  imageId: string
) {
  if (!(await missingThumbnails(db, 'image', imageId)).length) return
  const source = await db.query.images.findFirst({
    where: { id: imageId },
    columns: { data: true, checksum: true }
  })
  if (!source?.data) return
  const thumbnail = await thumbnailSource(Image.parse(source.data))
  const thumbnails: { size: number; bytes: ArrayBuffer }[] = []
  for (const size of [256, 512, 1024]) {
    try {
      const result = await env.IMAGES.input(thumbnail.blob.stream())
        .transform({ width: size, height: size, fit: 'scale-down' })
        .output({ format: 'image/webp', quality: 82 })
      thumbnails.push({ size, bytes: await result.response().arrayBuffer() })
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause)
      throw new Error(
        'Could not generate ' +
          size +
          'px thumbnail from ' +
          thumbnail.source +
          ': ' +
          detail,
        { cause }
      )
    }
  }

  // Fetch and encode before taking the lock so slow IIIF servers don't block edits.
  const { images } = schema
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
      await env.THUMBNAILS.put(`${imageId}/${size}.webp`, bytes, {
        httpMetadata: {
          contentType: 'image/webp',
          cacheControl: 'public, max-age=3600'
        }
      })
    }
    await tx
      .update(images)
      .set({ thumbnailUpdatedAt: new Date() })
      .where(eq(images.id, imageId))
  })
}
