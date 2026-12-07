import { and, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm'
import { schema, type DbOrTx } from '@allmaps/db'
import type { GeoreferencedMap, PartOf } from '@allmaps/annotation'
import { generateId } from '@allmaps/id/sync'

import { manifestNeedsYears } from './missing-years.js'
import type { ProcessingTask } from '../processing.js'

const { manifests, manifestsToCanvases, canvasesToImages, imageAliases } =
  schema

// Map uploads do not carry a manifest checksum. Recheck the publisher after a day.
export function recentlyFetchedManifest() {
  return sql<boolean>`${and(
    isNotNull(manifests.data),
    isNotNull(manifests.checksum),
    sql`${manifests.updatedAt} > now() - interval '1 day'`
  )}`
}

function collectManifestUrls(items: PartOf, urls: Set<string>) {
  for (const item of items) {
    if (item.type === 'Manifest' && /^https?:\/\//i.test(item.id))
      urls.add(item.id)
    if (item.partOf) collectManifestUrls(item.partOf, urls)
  }
}

export async function uploadedMapManifestTasks(
  db: DbOrTx,
  maps: GeoreferencedMap[]
): Promise<ProcessingTask[]> {
  const urls = new Set<string>()
  const imageIds = new Set<string>()
  const canvasIds = new Set<string>()
  for (const { resource } of maps) {
    collectManifestUrls(resource.partOf ?? [], urls)
    const ids = resource.type === 'Canvas' ? canvasIds : imageIds
    ids.add(generateId(resource.id))
  }

  // Include known parents for older annotations that omit partOf.
  const canonicalIds = db
    .select({ id: imageAliases.canonicalImageId })
    .from(imageAliases)
    .where(inArray(imageAliases.imageId, [...imageIds]))
  const linkedCanvases = db
    .select({ id: canvasesToImages.canvasId })
    .from(canvasesToImages)
    .where(
      or(
        inArray(canvasesToImages.imageId, [...imageIds]),
        inArray(canvasesToImages.imageId, canonicalIds)
      )
    )
  const parents = db
    .select({ id: manifestsToCanvases.manifestId })
    .from(manifestsToCanvases)
    .where(
      or(
        inArray(manifestsToCanvases.canvasId, [...canvasIds]),
        inArray(manifestsToCanvases.canvasId, linkedCanvases)
      )
    )
  return manifestProcessingTasks(db, urls, inArray(manifests.id, parents))
}

// Standalone manifest uploads and map uploads make the same scheduling decision.
export async function manifestProcessingTasks(
  db: DbOrTx,
  manifestUrls: Iterable<string>,
  knownParents?: SQL
) {
  const urls = new Set(manifestUrls)
  const ids = Array.from(urls, (url) => generateId(url))
  // Use one query parameter even for a bulk import.
  const requestedIds = sql`(select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`
  const records = await db
    .select({
      id: manifests.id,
      uri: manifests.uri,
      fresh: recentlyFetchedManifest(),
      needsYears: sql<boolean>`${manifestNeedsYears(db)}`
    })
    .from(manifests)
    .where(or(inArray(manifests.id, requestedIds), knownParents))

  const tasks: ProcessingTask[] = []
  for (const record of records) {
    if (!record.fresh) {
      urls.add(record.uri)
      continue
    }
    urls.delete(record.uri)
    if (record.needsYears)
      tasks.push({ type: 'metadata', manifestId: record.id, kind: 'year' })
  }
  for (const url of urls)
    tasks.push({ type: 'import', resourceType: 'manifest', url })
  return tasks
}
