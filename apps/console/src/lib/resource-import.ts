import {
  IIIF_BATCH_SIZE,
  prepareIiifImport,
  readImportRecords,
  type IiifImport
} from './iiif-import.js'
import { parseImportMaps, groupImportMaps } from './map-import.js'

import type { GeoreferencedMap } from '@allmaps/annotation'

export type IiifEntry = { resource: 'images' | 'manifests'; url: string }

export async function prepareResourceImport(
  source: File | string,
  signal: AbortSignal,
  allowAnnotations: boolean
) {
  const manifests = new Set<string>()
  const services = new Set<string>()
  const maps: GeoreferencedMap[] = []
  let single: IiifImport | undefined
  const records = await readImportRecords(source, signal)

  for (const { document, line } of records) {
    signal.throwIfAborted()
    try {
      const type =
        document && typeof document === 'object' && 'type' in document
          ? document.type
          : undefined
      if (type === 'Annotation' || type === 'AnnotationPage') {
        if (!allowAnnotations)
          throw new Error(
            'Only Allmaps admins can upload georeference annotations from the dashboard.'
          )
        for (const map of parseImportMaps(document)) maps.push(map)
      } else {
        // A feed URL identifies the entire file, never an individual manifest.
        const sourceUrl =
          line === undefined && typeof source === 'string' ? source : undefined
        const resource = await prepareIiifImport(document, signal, sourceUrl)
        if (line === undefined) single = resource
        const urls = resource.type === 'Image' ? services : manifests
        for (const url of resource.urls) urls.add(url)
      }
    } catch (cause) {
      signal.throwIfAborted()
      if (line === undefined) throw cause
      const message =
        cause instanceof Error ? cause.message : 'Invalid resource.'
      throw new Error(`Line ${line}: ${message}`, { cause })
    }
  }

  const iiif: IiifEntry[] = []
  for (const url of manifests) iiif.push({ resource: 'manifests', url })
  for (const url of services) iiif.push({ resource: 'images', url })
  return { iiif, single, images: await groupImportMaps(maps, signal) }
}

// Entries are grouped by endpoint, so one offset can resume a mixed upload.
export function nextIiifBatch(entries: IiifEntry[], offset: number) {
  const { resource } = entries[offset]
  const urls: string[] = []
  for (const entry of entries.slice(offset, offset + IIIF_BATCH_SIZE)) {
    if (entry.resource !== resource) break
    urls.push(entry.url)
  }
  return { resource, urls }
}
