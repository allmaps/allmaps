import { and, asc, eq, gte, isNotNull, isNull, or } from 'drizzle-orm'
import { yearProcessor } from '@allmaps/iiif-inspector'
import { schema, type Db } from '@allmaps/db'

// A map can appear on several sheets. Use the most specific evidence available,
// and only expose a year if all values at that level agree.
export function mapYear(db: Db, imageId: typeof schema.maps.imageId) {
  const { canvasesToImages, manifestsToCanvases, manifests, derivedMetadata } =
    schema
  const candidates = db.$with('year_candidates').as(
    db
      .selectDistinct({
        year: derivedMetadata.value,
        manifestLevel: isNull(derivedMetadata.canvasId).as('manifest_level')
      })
      .from(canvasesToImages)
      .innerJoin(
        manifestsToCanvases,
        eq(manifestsToCanvases.canvasId, canvasesToImages.canvasId)
      )
      .innerJoin(manifests, eq(manifests.id, manifestsToCanvases.manifestId))
      .innerJoin(
        derivedMetadata,
        and(
          eq(derivedMetadata.manifestId, manifests.id),
          eq(derivedMetadata.sourceChecksum, manifests.checksum),
          or(
            eq(derivedMetadata.canvasId, canvasesToImages.canvasId),
            isNull(derivedMetadata.canvasId)
          )
        )
      )
      .where(
        and(
          eq(canvasesToImages.imageId, imageId),
          eq(derivedMetadata.kind, yearProcessor.kind),
          gte(derivedMetadata.processorVersion, yearProcessor.version),
          isNotNull(derivedMetadata.value)
        )
      )
  )
  const preferredLevel = db
    .select({ level: candidates.manifestLevel })
    .from(candidates)
    .orderBy(asc(candidates.manifestLevel))
    .limit(1)
  const years = db
    .$with('preferred_years')
    .as(
      db
        .select({ year: candidates.year })
        .from(candidates)
        .where(eq(candidates.manifestLevel, preferredLevel))
    )
  return db
    .with(candidates, years)
    .select({ year: years.year })
    .from(years)
    .where(eq(db.$count(years), 1))
    .getSQL()
    .mapWith(Number)
}
