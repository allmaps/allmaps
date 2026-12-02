import {
  and,
  eq,
  exists,
  gte,
  isNotNull,
  isNull,
  notExists,
  or,
  type SQL
} from 'drizzle-orm'
import { schema, type Db } from '@allmaps/db'
import { yearProcessor } from '@allmaps/iiif-inspector'

const { derivedMetadata, manifests, manifestsToCanvases } = schema

export function manifestNeedsYears(db: Db) {
  function missingResult(canvas: SQL) {
    return notExists(
      db
        .select({ kind: derivedMetadata.kind })
        .from(derivedMetadata)
        .where(
          and(
            eq(derivedMetadata.manifestId, manifests.id),
            canvas,
            eq(derivedMetadata.kind, yearProcessor.kind),
            eq(derivedMetadata.sourceChecksum, manifests.checksum),
            gte(derivedMetadata.processorVersion, yearProcessor.version)
          )
        )
    )
  }

  const missingManifestYear = missingResult(isNull(derivedMetadata.canvasId))
  const missingCanvasYear = exists(
    db
      .select({ id: manifestsToCanvases.canvasId })
      .from(manifestsToCanvases)
      .where(
        and(
          eq(manifestsToCanvases.manifestId, manifests.id),
          missingResult(
            eq(derivedMetadata.canvasId, manifestsToCanvases.canvasId)
          )
        )
      )
  )
  return and(
    isNotNull(manifests.data),
    isNotNull(manifests.checksum),
    or(missingManifestYear, missingCanvasYear)
  )
}
