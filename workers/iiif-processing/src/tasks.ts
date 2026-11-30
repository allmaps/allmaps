import { and, eq, sql } from 'drizzle-orm'
import { schema, type Db, type DbOrTx } from '@allmaps/db'
import { generateChecksum, generateId } from '@allmaps/id'
import { Image, Manifest } from '@allmaps/iiif-parser'
import { ResponseError } from '@allmaps/api-shared'
import {
  sourceRecentlyVerified,
  missingThumbnails,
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
    const response = await fetchSource(task.url)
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
    const [previous] = await tx
      .select({ checksum: table.checksum, uri: table.uri })
      .from(table)
      .where(eq(table.id, id))
      .for('update')
    if (
      previous?.checksum === checksum &&
      (task.expectedId || task.resourceType === 'manifest')
    ) {
      await tx
        .update(table)
        .set({ updatedAt: new Date() })
        .where(eq(table.id, id))
      return { id, uri: previous.uri, checksum }
    }
    const options = {
      allowedUrlDomains: task.domains,
      allowedParsedUriDomains:
        task.resourceType === 'image' ? task.domains : undefined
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
            verifiedSource: { url: task.url, data },
            expectedChecksum: task.checksum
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

async function thumbnailSource(info: Image, images: ImagesBinding) {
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
  const request =
    advertised && !info.supportsAnyRegionAndSize
      ? { size: advertised }
      : info.getImageRequest({ width: edge, height: edge }, 'contain')
  if (!Array.isArray(request))
    return boundedBlob(await fetchSource(info.getImageUrl(request)))
  // Compose the low-resolution tile grid once, then resize the complete sheet.
  const width = request[0].reduce((sum, tile) => sum + tile.size!.width, 0)
  const height = request.reduce((sum, row) => sum + row[0].size!.height, 0)
  if (width * height > 16_000_000 || request.flat().length > 64)
    throw new ResponseError(
      'IIIF service has no bounded thumbnail representation',
      422
    )
  let base: ImageTransformer | undefined
  let top = 0
  for (const row of request) {
    let left = 0
    for (const tile of row) {
      const blob = await boundedBlob(await fetchSource(info.getImageUrl(tile)))
      if (!base)
        base = images.input(blob.stream()).transform({
          border: {
            right: width - tile.size!.width,
            bottom: height - tile.size!.height
          }
        })
      else base = base.draw(blob.stream(), { left, top })
      left += tile.size!.width
    }
    top += row[0].size!.height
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
        result.image(),
        { httpMetadata: { contentType: 'image/webp' } }
      )
    }
    await tx
      .update(images)
      .set({ thumbnailUpdatedAt: new Date() })
      .where(eq(images.id, imageId))
  })
}
