import { and, eq, sql } from 'drizzle-orm'
import { schema, type Db, type DbOrTx } from '@allmaps/db'
import { generateChecksum, generateId } from '@allmaps/id'
import { Image, Manifest } from '@allmaps/iiif-parser'
import { ResponseError } from '@allmaps/api-shared'
import {
  sourceRecentlyVerified,
  missingThumbnails,
  fetchIiifResource,
  createParsedManifest,
  createImageFromUrl
} from '@allmaps/api-shared/db'
import type { ProcessingTask } from '@allmaps/api-shared/processing'

async function fetchSource(url: string) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Allmaps IIIF processing' },
    signal: AbortSignal.timeout(30000)
  })
  if (!response.ok) throw new Error(`Upstream returned ${response.status}`)
  return response
}

// A transaction-scoped lock bounds concurrent workflow fetches to one per publisher.
async function lockPublisher(db: DbOrTx, url: string) {
  await db.execute(
    sql`select pg_advisory_xact_lock(5230, hashtext(${new URL(url).hostname}))`
  )
}

export async function importResource(
  db: Db,
  task: Extract<ProcessingTask, { type: 'import' }>
) {
  return db.transaction(async (tx) => {
    await lockPublisher(tx, task.url)
    const table =
      task.resourceType === 'image' ? schema.images : schema.manifests
    if (task.expectedId && task.checksum) {
      const [saved] = await tx
        .select({ id: table.id, uri: table.uri })
        .from(table)
        .where(
          and(
            eq(table.id, task.expectedId),
            eq(table.checksum, task.checksum),
            sourceRecentlyVerified(table)
          )
        )
      if (saved) return { ...saved, checksum: task.checksum }
    }
    const response = await fetchIiifResource(
      task.url,
      task.domains,
      AbortSignal.timeout(30000)
    )
    const data: unknown = await response.json()
    const checksum = await generateChecksum(data)
    if (task.checksum && checksum !== task.checksum)
      throw new ResponseError('Checksum mismatch', 422)
    const parsed =
      task.resourceType === 'image' ? Image.parse(data) : Manifest.parse(data)
    const id = await generateId(parsed.uri)
    if (task.expectedId && id !== task.expectedId)
      throw new ResponseError('Canonical resource ID mismatch', 422)
    if (
      task.domains &&
      task.resourceType === 'image' &&
      !task.domains.includes(new URL(parsed.uri).hostname)
    )
      throw new ResponseError(
        'Canonical image domain is outside the organization',
        422
      )
    // Explicit registrations rebuild service associations using current publisher domains.
    if (task.expectedId) {
      const [unchanged] = await tx
        .update(table)
        .set({ updatedAt: new Date() })
        .where(and(eq(table.id, id), eq(table.checksum, checksum)))
        .returning({ id: table.id, uri: table.uri })
      if (unchanged) return { ...unchanged, checksum }
    }
    const options = {
      allowedUrlDomains: task.domains,
      allowedParsedUriDomains: task.domains
    }
    const result =
      task.resourceType === 'manifest'
        ? await createParsedManifest(
            tx,
            data,
            response.url || task.url,
            task.expectedId,
            options
          )
        : await createImageFromUrl(tx, task.url, {
            ...options,
            verifiedSource: { url: task.url, data }
          })
    if (task.expectedId && result.id !== task.expectedId)
      throw new ResponseError('Canonical resource ID mismatch', 422)
    return {
      id: result.id,
      uri: result.uri,
      checksum: task.resourceType === 'manifest' ? checksum : undefined
    }
  })
}

export async function thumbnailSource(info: Image, images: ImagesBinding) {
  const edge = Math.min(1024, Math.max(info.width, info.height))
  // Level 0 publishers may advertise a fixed set of sizes. Prefer the closest
  // one on a proportional scale so portrait and landscape images behave alike.
  const advertised = info.sizes
    ?.filter((size) => size.width * size.height <= 16_000_000)
    .sort(
      (a, b) =>
        Math.abs(Math.log(Math.max(a.width, a.height) / edge)) -
        Math.abs(Math.log(Math.max(b.width, b.height) / edge))
    )[0]
  if (advertised && !info.supportsAnyRegionAndSize)
    return boundedBlob(
      await fetchSource(info.getImageUrl({ size: advertised }))
    )
  if (info.supportsAnyRegionAndSize) {
    const request = info.getImageRequest(
      { width: edge, height: edge },
      'contain'
    )
    if (!Array.isArray(request))
      return boundedBlob(await fetchSource(info.getImageUrl(request)))
  }

  const targetScale = Math.max(info.width, info.height) / edge
  const level = info.tileZoomLevels
    .filter(({ columns, rows, scaleFactor }) => {
      const width = Math.ceil(info.width / scaleFactor)
      const height = Math.ceil(info.height / scaleFactor)
      return columns * rows <= 64 && width * height <= 16_000_000
    })
    .sort(
      (a, b) =>
        Math.abs(a.scaleFactor - targetScale) -
        Math.abs(b.scaleFactor - targetScale)
    )[0]
  if (!level)
    throw new ResponseError(
      'IIIF service has no bounded thumbnail representation',
      422
    )
  const width = Math.ceil(info.width / level.scaleFactor)
  const height = Math.ceil(info.height / level.scaleFactor)
  let base: ImageTransformer | undefined
  for (let row = 0; row < level.rows; row++) {
    for (let column = 0; column < level.columns; column++) {
      const tile = info.getTileImageRequest(level, column, row)
      const blob = await boundedBlob(await fetchSource(info.getImageUrl(tile)))
      if (!base)
        base = images.input(blob.stream()).transform({
          border: {
            right: width - tile.size!.width,
            bottom: height - tile.size!.height
          }
        })
      else
        base = base.draw(blob.stream(), {
          left: column * level.width,
          top: row * level.height
        })
    }
  }
  if (!base) throw new Error('Empty IIIF tile grid')
  return (await base.output({ format: 'image/png' })).response().blob()
}

async function boundedBlob(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Empty upstream image')
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > 20 * 1024 * 1024) {
      await reader.cancel()
      throw new ResponseError('Upstream thumbnail exceeds 20 MiB', 422)
    }
    chunks.push(new Uint8Array(value))
  }
  return new Blob(chunks)
}

export async function publishThumbnails(
  db: Db,
  env: { IMAGES: ImagesBinding; THUMBNAILS: Pick<R2Bucket, 'put'> },
  imageId: string,
  force: boolean
) {
  const images = schema.images
  await db.transaction(async (tx) => {
    const [publisher] = await tx
      .select({ uri: images.uri })
      .from(images)
      .where(eq(images.id, imageId))
    if (!publisher) return
    await lockPublisher(tx, publisher.uri)
    const [row] = await tx
      .select()
      .from(images)
      .where(eq(images.id, imageId))
      .for('update')
    if (
      !row ||
      !(await missingThumbnails(tx, 'image', imageId, { force })).length
    )
      return
    let sourceData = row.data
    if (!sourceData) {
      const infoUrl = row.uri.replace(/\/$/, '') + '/info.json'
      const response = await fetchSource(infoUrl)
      sourceData = await response.json()
    }
    const info = Image.parse(sourceData)
    const blob = await thumbnailSource(info, env.IMAGES)
    for (const size of [256, 512, 1024]) {
      const result = await env.IMAGES.input(blob.stream())
        .transform({ width: size, height: size, fit: 'scale-down' })
        .output({ format: 'image/webp', quality: 82 })
      await env.THUMBNAILS.put(
        `thumbnails/${imageId}/${size}.webp`,
        await result.response().arrayBuffer(),
        { httpMetadata: { contentType: 'image/webp' } }
      )
    }
    await tx
      .update(images)
      .set({ thumbnailUpdatedAt: new Date() })
      .where(eq(images.id, imageId))
  })
}
