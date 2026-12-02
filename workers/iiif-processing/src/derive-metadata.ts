import { and, eq, isNull } from 'drizzle-orm'
import { schema, type Db, type DbTransaction } from '@allmaps/db'
import { generateId } from '@allmaps/id/sync'
import { Image, Manifest } from '@allmaps/iiif-parser'
import {
  getMetadataProcessors,
  type ProcessingResource
} from '@allmaps/iiif-inspector'

const { derivedMetadata, images, manifests } = schema

export type MetadataPage = { offset: number; checksum: string }

export async function deriveMetadata(
  db: Db,
  resourceType: 'manifest' | 'image',
  resourceId: string,
  page: MetadataPage | null,
  { kind, limit = 128 }: { kind?: string; limit?: number } = {}
) {
  const source = resourceType === 'image' ? images : manifests
  return db.transaction(async (transaction) => {
    // Keep the source locked through all result writes for this page. A retried
    // task must never overwrite results derived from a newer source.
    const [row] = await transaction
      .select({ data: source.data, checksum: source.checksum })
      .from(source)
      .where(eq(source.id, resourceId))
      .for('update')
    if (!row?.data || !row.checksum) return null
    if (page && page.checksum !== row.checksum) return null

    const root =
      resourceType === 'image'
        ? Image.parse(row.data)
        : Manifest.parse(row.data)
    const resources =
      root instanceof Manifest ? [root, ...root.canvases] : [root]
    const offset = page?.offset ?? 0
    const end = offset + limit
    for (const resource of resources.slice(offset, end)) {
      await deriveForResource(
        transaction,
        resourceId,
        resource,
        row.checksum,
        kind
      )
    }
    return end < resources.length
      ? { offset: end, checksum: row.checksum }
      : null
  })
}

function metadataOwner(resource: ProcessingResource, sourceId: string) {
  if (resource.type === 'image') {
    return {
      ids: { imageId: sourceId },
      matches: eq(derivedMetadata.imageId, sourceId)
    }
  }

  const inManifest = eq(derivedMetadata.manifestId, sourceId)
  if (resource.type === 'canvas') {
    const canvasId = generateId(resource.uri)
    return {
      ids: { manifestId: sourceId, canvasId },
      matches: and(inManifest, eq(derivedMetadata.canvasId, canvasId))
    }
  }

  return {
    ids: { manifestId: sourceId },
    matches: and(inManifest, isNull(derivedMetadata.canvasId))
  }
}

async function deriveForResource(
  transaction: DbTransaction,
  resourceId: string,
  resource: ProcessingResource,
  sourceChecksum: string,
  kind?: string
) {
  const owner = metadataOwner(resource, resourceId)
  for (const processor of getMetadataProcessors(resource.type)) {
    if (kind && processor.kind !== kind) continue
    const sameResult = and(
      owner.matches,
      eq(derivedMetadata.kind, processor.kind)
    )
    const [previous] = await transaction
      .select({
        checksum: derivedMetadata.sourceChecksum,
        version: derivedMetadata.processorVersion
      })
      .from(derivedMetadata)
      .where(sameResult)
    if (
      previous?.checksum === sourceChecksum &&
      previous.version >= processor.version
    )
      continue

    const { value, details } = processor.derive(resource)
    const result = {
      value,
      details: details ?? null,
      sourceChecksum,
      processorVersion: processor.version,
      computedAt: new Date()
    }
    if (previous) {
      await transaction.update(derivedMetadata).set(result).where(sameResult)
    } else {
      await transaction
        .insert(derivedMetadata)
        .values({ ...owner.ids, kind: processor.kind, ...result })
    }
  }
}
