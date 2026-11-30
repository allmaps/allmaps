import { and, asc, gt, isNotNull } from 'drizzle-orm'
import { schema, type Db } from '@allmaps/db'
import type { ResourceType } from '@allmaps/iiif-inspector'
import type { ProcessingTask } from './processing.js'
import { missingMetadata, thumbnailEligible } from './queries/freshness.js'

export type BackfillOptions = {
  mode: 'all' | 'metadata' | 'thumbnails'
  thumbnailsEnabled: boolean
  force?: boolean
  target?: ResourceType
  kind?: string
  limit?: number
}
export const backfillPhases = ['manifest', 'image', 'thumbnail'] as const
type Phase = (typeof backfillPhases)[number]

export function eligibleResources(
  db: Db,
  phase: Phase,
  options: BackfillOptions
) {
  const table = phase === 'manifest' ? schema.manifests : schema.images
  if (phase === 'thumbnail') {
    if (!options.thumbnailsEnabled || options.mode === 'metadata') return
    return thumbnailEligible(db, options.force)
  }
  if (options.mode === 'thumbnails') return
  const missing = missingMetadata(db, phase, options)
  if (!missing) return // No registered processor matches this phase and selection.
  return and(
    isNotNull(table.data),
    isNotNull(table.checksum),
    options.force ? undefined : missing
  )
}

export async function selectBackfillPage(
  db: Db,
  phase: Phase,
  options: BackfillOptions,
  cursor: string,
  limit: number
) {
  const table = phase === 'manifest' ? schema.manifests : schema.images
  const where = eligibleResources(db, phase, options)
  if (!where) return []
  return db
    .select({ id: table.id, checksum: table.checksum })
    .from(table)
    .where(and(gt(table.id, cursor), where))
    .orderBy(asc(table.id))
    .limit(limit)
}

export function backfillTask(
  phase: Phase,
  row: { id: string; checksum: string | null },
  options: BackfillOptions
): ProcessingTask {
  if (phase === 'thumbnail')
    return { type: 'thumbnail', imageId: row.id, force: options.force }
  return {
    type: 'metadata',
    resourceType: phase,
    resourceId: row.id,
    sourceChecksum: row.checksum ?? undefined,
    kind: options.kind,
    target: options.target,
    force: options.force
  }
}
