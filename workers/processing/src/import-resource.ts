import { and, eq, sql } from 'drizzle-orm'
import { schema, type Db, type DbOrTx } from '@allmaps/db'
import { generateChecksum, generateId } from '@allmaps/id'
import { Image, Manifest } from '@allmaps/iiif-parser'
import { ResponseError } from '@allmaps/api-shared'
import {
  findMatchingSource,
  recentlyFetchedManifest,
  fetchIiifDocument,
  createManifest,
  createParsedManifest,
  createImageFromUrl
} from '@allmaps/api-shared/db'
import type { ImportTask } from '@allmaps/api-shared/processing'

// A transaction-scoped lock bounds concurrent workflow fetches to one per publisher.
async function lockPublisher(db: DbOrTx, url: string) {
  await db.execute(
    sql`select pg_advisory_xact_lock(5230, hashtext(${new URL(url).hostname}))`
  )
}

// Two submissions can miss the source before either worker commits it.
async function reuseRecentManifest(tx: DbOrTx, task: ImportTask) {
  const { manifests } = schema
  const id = await generateId(task.url)
  const [saved] = await tx
    .select({
      id: manifests.id,
      uri: manifests.uri,
      data: task.checksum ? manifests.data : sql<null>`null`
    })
    .from(manifests)
    .where(and(eq(manifests.id, id), recentlyFetchedManifest()))
  if (!saved) return
  // Direct imports checksum the publisher JSON, not the normalized IIIF.
  if (task.checksum && (await generateChecksum(saved.data)) !== task.checksum)
    return
  return { id: saved.id, uri: saved.uri }
}

export async function importResource(db: Db, task: ImportTask) {
  return db.transaction(async (tx) => {
    await lockPublisher(tx, task.url)
    if (task.expectedId && task.checksum && !task.domains) {
      const current = await findMatchingSource(
        tx,
        task.resourceType,
        task.expectedId,
        task.checksum,
        task.editedImage?.uri
      )
      if (current) return current
    }
    if (task.resourceType === 'manifest' && !task.expectedId && !task.domains) {
      const current = await reuseRecentManifest(tx, task)
      if (current) return current
    }
    const signal = AbortSignal.timeout(30000)
    if (task.resourceType === 'manifest' && task.expectedId && !task.domains) {
      return createManifest(
        tx,
        task.expectedId,
        task.url,
        signal,
        task.editedImage
      )
    }
    const { data, url } = await fetchIiifDocument(
      task.url,
      task.resourceType,
      task.domains,
      signal
    )
    if (
      !task.expectedId &&
      task.checksum &&
      (await generateChecksum(data)) !== task.checksum
    )
      throw new ResponseError('Checksum mismatch', 422)
    const parsed =
      task.resourceType === 'image' ? Image.parse(data) : Manifest.parse(data)
    const id = await generateId(parsed.uri)
    if (task.expectedId && id !== task.expectedId)
      throw new ResponseError('Canonical resource ID mismatch', 422)
    const options = {
      signal,
      allowedUrlDomains: task.domains,
      allowedParsedUriDomains: task.domains
    }
    const result =
      task.resourceType === 'manifest'
        ? await createParsedManifest(tx, data, url, task.expectedId, options)
        : await createImageFromUrl(tx, task.url, {
            ...options,
            verifiedSource: { url: task.url, data }
          })
    if (task.expectedId && result.id !== task.expectedId)
      throw new ResponseError('Canonical resource ID mismatch', 422)
    if (task.resourceType === 'image' && result.id === id)
      await tx
        .update(schema.images)
        .set({ updatedAt: new Date() })
        .where(eq(schema.images.id, id))
    return { id: result.id, uri: result.uri }
  })
}
