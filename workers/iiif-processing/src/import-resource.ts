import { and, eq, sql } from 'drizzle-orm'
import { schema, type Db, type DbOrTx } from '@allmaps/db'
import { generateChecksum, generateId } from '@allmaps/id'
import { Image, Manifest } from '@allmaps/iiif-parser'
import { ResponseError } from '@allmaps/api-shared'
import {
  findFreshSource,
  fetchIiifResource,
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

export async function importResource(db: Db, task: ImportTask) {
  return db.transaction(async (tx) => {
    await lockPublisher(tx, task.url)
    if (task.expectedId && task.checksum && !task.domains) {
      const current = await findFreshSource(
        tx,
        task.resourceType,
        task.expectedId,
        task.checksum
      )
      if (current) return current
    }
    const signal = AbortSignal.timeout(30000)
    const response = await fetchIiifResource(task.url, task.domains, signal)
    const data: unknown = await response.json()
    if (task.checksum && (await generateChecksum(data)) !== task.checksum)
      throw new ResponseError('Checksum mismatch', 422)
    const parsed =
      task.resourceType === 'image' ? Image.parse(data) : Manifest.parse(data)
    const id = await generateId(parsed.uri)
    if (task.expectedId && id !== task.expectedId)
      throw new ResponseError('Canonical resource ID mismatch', 422)
    const source =
      task.resourceType === 'image' ? schema.images : schema.manifests
    // Explicit registrations rebuild service associations even for an unchanged source.
    if (
      task.expectedId &&
      task.checksum &&
      !task.domains &&
      parsed.uri === task.url.replace(/\/info\.json$/, '')
    ) {
      const [unchanged] = await tx
        .update(source)
        .set({ updatedAt: new Date() })
        .where(and(eq(source.id, id), eq(source.checksum, task.checksum)))
        .returning({ id: source.id, uri: source.uri })
      if (unchanged) return unchanged
    }
    const options = {
      signal,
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
    if (task.resourceType === 'image' && result.id === id)
      await tx
        .update(schema.images)
        .set({ updatedAt: new Date() })
        .where(eq(schema.images.id, id))
    return { id: result.id, uri: result.uri }
  })
}
