import { and, eq, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm'
import { schema, type Db, type DbTransaction } from '@allmaps/db'
import { generateId, generateChecksum } from '@allmaps/id/sync'
import { Image, Manifest, type Canvas } from '@allmaps/iiif-parser'
import {
  getMetadataProcessors,
  type MetadataProcessor
} from '@allmaps/iiif-inspector'

const { derivedMetadata, images, manifests } = schema

export type MetadataPage = { offset: number; checksum: string; scanId?: string }

export async function deriveMetadata(
  db: Db,
  resourceType: 'manifest' | 'image',
  resourceId: string,
  page: MetadataPage | null,
  {
    kind,
    limit = 128,
    shareLargeScan = false
  }: { kind?: string; limit?: number; shareLargeScan?: boolean } = {}
) {
  const isManifest = resourceType === 'manifest'
  const source = isManifest ? manifests : images

  return db.transaction(async (transaction) => {
    // Serialize page writes with imports of newer source data.
    const [row] = await transaction
      .select({ checksum: source.checksum, updatedAt: source.updatedAt })
      .from(source)
      .where(eq(source.id, resourceId))
      .for('update')
    const checksum = row?.checksum
    if (!checksum || (page && page.checksum !== checksum)) return null

    const owner = isManifest
      ? and(
          eq(derivedMetadata.manifestId, resourceId),
          isNull(derivedMetadata.canvasId)
        )
      : eq(derivedMetadata.imageId, resourceId)
    const rootRows = await transaction
      .select()
      .from(derivedMetadata)
      .where(owner)
    const pending = pendingProcessors(rootRows, checksum, resourceType, kind)
    if (!pending.size) return null

    const [document] = await transaction
      .select({ data: source.data })
      .from(source)
      .where(eq(source.id, resourceId))
    if (!document?.data) return null
    const root = isManifest
      ? Manifest.parse(document.data)
      : Image.parse(document.data)

    const pendingCanvases = [...pending.values()].flatMap(({ canvas }) =>
      canvas ? [canvas] : []
    )
    if (root instanceof Manifest && pendingCanvases.length) {
      if (!page && shareLargeScan && root.canvases.length > limit) {
        // Join concurrent uploads in one durable scan before deriving any canvas.
        // Include the source revision so A → B → A can run again after replacement.
        const versions = (['manifest', 'canvas'] as const).flatMap((type) =>
          getMetadataProcessors(type).map((processor) => [
            type,
            processor.kind,
            processor.version
          ])
        )
        const revision = generateChecksum([
          checksum,
          row.updatedAt.toISOString(),
          versions
        ])
        return {
          offset: 0,
          checksum,
          scanId: 'scan-' + resourceId + '-' + revision
        }
      }
      const offset = page?.offset ?? 0
      const canvases = root.canvases.slice(offset, offset + limit)
      for (const processor of pendingCanvases) {
        await saveCanvasValues(
          transaction,
          resourceId,
          checksum,
          canvases,
          processor
        )
      }
      const next = offset + canvases.length
      if (next < root.canvases.length) return { offset: next, checksum }
      // A canvas that lost its value produced no upsert. Remove its old evidence.
      for (const processor of pendingCanvases) {
        await transaction
          .delete(derivedMetadata)
          .where(
            and(
              eq(derivedMetadata.manifestId, resourceId),
              isNotNull(derivedMetadata.canvasId),
              eq(derivedMetadata.kind, processor.kind),
              isNotNull(derivedMetadata.value),
              or(
                ne(derivedMetadata.sourceChecksum, checksum),
                lt(derivedMetadata.processorVersion, processor.version)
              )
            )
          )
      }
    }

    // Only the last page certifies that every canvas was inspected for this kind.
    for (const [kind, { root: processor, canvas, stored }] of pending) {
      const current = stored?.sourceChecksum === checksum ? stored : undefined
      const result = processor?.derive(root)
      const values = {
        sourceChecksum: checksum,
        processorVersion: processor?.version ?? current?.processorVersion ?? 0,
        canvasProcessorVersion:
          canvas?.version ?? current?.canvasProcessorVersion ?? null,
        value: result ? result.value : (current?.value ?? null),
        details: result ? (result.details ?? null) : (current?.details ?? null),
        computedAt: new Date()
      }
      if (stored) {
        await transaction
          .update(derivedMetadata)
          .set(values)
          .where(and(owner, eq(derivedMetadata.kind, kind)))
      } else {
        const identifiers = isManifest
          ? { manifestId: resourceId }
          : { imageId: resourceId }
        await transaction
          .insert(derivedMetadata)
          .values({ ...identifiers, kind, ...values })
      }
    }
    return null
  })
}

type StoredMetadata = typeof derivedMetadata.$inferSelect
type PendingProcessors = {
  stored?: StoredMetadata
  root?: MetadataProcessor
  canvas?: MetadataProcessor
}

function pendingProcessors(
  rows: StoredMetadata[],
  checksum: string,
  resourceType: 'manifest' | 'image',
  kind?: string
) {
  const rootProcessors = getMetadataProcessors(resourceType)
  const canvasProcessors =
    resourceType === 'manifest' ? getMetadataProcessors('canvas') : []
  const pending = new Map<string, PendingProcessors>()
  for (const [level, processors] of [
    ['root', rootProcessors],
    ['canvas', canvasProcessors]
  ] as const) {
    for (const processor of processors) {
      if (kind && processor.kind !== kind) continue
      const stored = rows.find((row) => row.kind === processor.kind)
      const version =
        level === 'root'
          ? stored?.processorVersion
          : stored?.canvasProcessorVersion
      if (
        stored?.sourceChecksum === checksum &&
        version != null &&
        version >= processor.version
      )
        continue
      pending.set(processor.kind, {
        ...pending.get(processor.kind),
        stored,
        [level]: processor
      })
    }
  }
  return pending
}

async function saveCanvasValues(
  transaction: DbTransaction,
  manifestId: string,
  sourceChecksum: string,
  canvases: Canvas[],
  processor: MetadataProcessor
) {
  const records = new Map<string, typeof derivedMetadata.$inferInsert>()
  for (const canvas of canvases) {
    const { value, details } = processor.derive(canvas)
    if (value === null) continue
    const canvasId = generateId(canvas.uri)
    records.set(canvasId, {
      manifestId,
      canvasId,
      kind: processor.kind,
      value,
      details: details ?? null,
      processorVersion: processor.version,
      sourceChecksum
    })
  }
  if (!records.size) return
  await transaction
    .insert(derivedMetadata)
    .values([...records.values()])
    .onConflictDoUpdate({
      target: [
        derivedMetadata.manifestId,
        derivedMetadata.canvasId,
        derivedMetadata.kind
      ],
      targetWhere: isNotNull(derivedMetadata.canvasId),
      set: {
        value: sql`excluded.value`,
        details: sql`excluded.details`,
        sourceChecksum,
        processorVersion: processor.version,
        computedAt: new Date()
      },
      setWhere: or(
        ne(derivedMetadata.sourceChecksum, sourceChecksum),
        lt(derivedMetadata.processorVersion, processor.version)
      )
    })
}
