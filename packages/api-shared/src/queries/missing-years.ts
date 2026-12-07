import { and, eq, gte, isNotNull, isNull, notExists } from 'drizzle-orm'
import { schema, type DbOrTx } from '@allmaps/db'
import { yearProcessor } from '@allmaps/iiif-inspector'

const { derivedMetadata, manifests } = schema

export function manifestNeedsYears(db: DbOrTx) {
  const completedScan = db
    .select({ kind: derivedMetadata.kind })
    .from(derivedMetadata)
    .where(
      and(
        eq(derivedMetadata.manifestId, manifests.id),
        isNull(derivedMetadata.canvasId),
        eq(derivedMetadata.kind, yearProcessor.kind),
        eq(derivedMetadata.sourceChecksum, manifests.checksum),
        gte(derivedMetadata.processorVersion, yearProcessor.version),
        gte(derivedMetadata.canvasProcessorVersion, yearProcessor.version)
      )
    )

  return and(
    isNotNull(manifests.data),
    isNotNull(manifests.checksum),
    notExists(completedScan)
  )
}
