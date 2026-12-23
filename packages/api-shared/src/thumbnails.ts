import { refreshMapColorInputs } from './queries/map-processes.js'
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { ZodError } from 'zod'
import { schema, type Db, type DbOrTx } from '@allmaps/db'
import { generateId } from '@allmaps/id'
import { generateIiifChecksum, Image } from '@allmaps/iiif-parser'
import {
  fetchIiifDocument,
  storeImage,
  type PublisherFetch
} from './queries/iiif.js'
import {
  missingThumbnails,
  thumbnailEligible,
  thumbnailProcessorVersion
} from './queries/thumbnails.js'
import {
  thumbnailSource,
  type ThumbnailInput,
  type JpegDecoder
} from './thumbnail-source.js'

export {
  PublisherHtmlError,
  isPublisherChallenge,
  type PublisherFetch
} from './queries/iiif.js'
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
  publisherFetch?: PublisherFetch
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

async function ensureImageInfo(
  db: DbOrTx,
  imageId: string,
  publisherFetch?: PublisherFetch
) {
  const { images } = schema
  const eligible = and(eq(images.id, imageId), thumbnailEligible(db))
  const [source] = await db
    .select({ uri: images.uri, data: images.data })
    .from(images)
    .where(eligible)
  if (!source) return

  if (source.data !== null) {
    try {
      Image.parse(source.data)
      return
    } catch (error) {
      // Older records may contain only a partial image service description.
      if (!(error instanceof ZodError)) throw error
    }
  }

  const url = new URL(source.uri)
  url.pathname = url.pathname.replace(/\/$/, '') + '/info.json'
  const { data } = await fetchIiifDocument(
    url.href,
    'image',
    [url.hostname],
    AbortSignal.timeout(30000),
    publisherFetch
  )
  const declaredUri = Image.parse(data).uri
  if (declaredUri !== source.uri || (await generateId(declaredUri)) !== imageId)
    throw new Error(
      'Thumbnail info.json declares a different image service on ' +
        url.hostname
    )

  // Let a concurrent import win, and never recreate a removed or archived row.
  const [unchanged] = await db
    .select({ id: images.id })
    .from(images)
    .where(
      and(
        eligible,
        eq(images.uri, source.uri),
        source.data === null
          ? isNull(images.data)
          : eq(images.data, source.data)
      )
    )
    .for('update')
  if (unchanged) await storeImage(db, data)
}

export async function publishThumbnails(
  db: Db,
  bucket: ThumbnailBucket,
  codecs: ThumbnailCodecs,
  imageId: string
) {
  // Commit fetched metadata even if encoding or uploading later fails.
  const lock = sql`select pg_advisory_xact_lock(5231, hashtext(${imageId}))`
  await db.transaction(async (tx) => {
    await tx.execute(lock)
    await ensureImageInfo(tx, imageId, codecs.publisherFetch)
  })
  return db.transaction(async (tx) => {
    // Serialize only thumbnail workers for this image. Edits can still commit during rendering.
    await tx.execute(lock)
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
    codecs.decodeJpeg,
    codecs.publisherFetch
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
