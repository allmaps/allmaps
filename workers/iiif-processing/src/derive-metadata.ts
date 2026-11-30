import { and, eq, isNull } from 'drizzle-orm'
import { schema, type Db, type DbTransaction } from '@allmaps/db'
import { generateId } from '@allmaps/id/sync'
import { Image, Manifest } from '@allmaps/iiif-parser'
import {
  getMetadataProcessors,
  type ProcessingResource
} from '@allmaps/iiif-inspector'
import type { MetadataTask } from '@allmaps/api-shared/processing'

const { derivedMetadata, images, manifests } = schema

export async function deriveMetadata(
  db: Db,
  task: MetadataTask,
  offset: number,
  limit = 128
) {
  const source = task.resourceType === 'image' ? images : manifests
  return db.transaction(async (transaction) => {
    // Keep the source locked through all result writes for this page. A retried
    // task must never overwrite results derived from a newer source.
    const [row] = await transaction
      .select({ data: source.data, checksum: source.checksum })
      .from(source)
      .where(eq(source.id, task.resourceId))
      .for('update')
    if (!row?.data || !row.checksum)
      throw new Error('Missing verified IIIF JSON')
    if (task.sourceChecksum && task.sourceChecksum !== row.checksum)
      return false

    const root =
      task.resourceType === 'image'
        ? Image.parse(row.data)
        : Manifest.parse(row.data)
    const resources =
      root instanceof Manifest ? [root, ...root.canvases] : [root]
    const end = offset + limit
    for (const resource of resources.slice(offset, end)) {
      if (!task.target || task.target === resource.type)
        await deriveForResource(transaction, task, resource, row.checksum)
    }
    return end < resources.length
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
  task: MetadataTask,
  resource: ProcessingResource,
  sourceChecksum: string
) {
  const owner = metadataOwner(resource, task.resourceId)
  for (const processor of getMetadataProcessors(resource.type)) {
    if (task.kind && processor.kind !== task.kind) continue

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
      !task.force &&
      previous?.checksum === sourceChecksum &&
      previous.version === processor.version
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
