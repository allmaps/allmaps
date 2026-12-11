import { Collection } from '@allmaps/iiif-parser'

import { httpUrl, requestJson } from './http.ts'
import type { HttpOptions } from './http.ts'

function resourceObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected a IIIF resource object')
  }
  return value as Record<string, unknown>
}

function resourceUrl(resource: Record<string, unknown>) {
  const value = resource['@id'] ?? resource.id
  if (typeof value !== 'string') throw new Error('Missing IIIF resource URL')
  return httpUrl(value)
}

function pageUrl(value: unknown) {
  return typeof value === 'string'
    ? httpUrl(value)
    : resourceUrl(resourceObject(value))
}

export async function discoverManifestUrls(
  sourceUrl: string,
  options: HttpOptions = {}
): Promise<string[]> {
  const visitedCollections = new Set<string>()
  const manifests = new Set<string>()

  async function visit(url: string, embedded?: Record<string, unknown>) {
    if (visitedCollections.has(url)) return
    visitedCollections.add(url)

    try {
      const source =
        embedded ?? resourceObject(await requestJson(url, {}, options))
      const canonicalUrl = resourceUrl(source)
      const type = source['@type'] ?? source.type
      if (type === 'Manifest' || type === 'sc:Manifest') {
        manifests.add(url)
        return
      }
      if (canonicalUrl !== url && visitedCollections.has(canonicalUrl)) return
      visitedCollections.add(canonicalUrl)

      // Presentation 2 members supersede the legacy lists. Keep the raw source
      // for paging links and embedded collections, which normalization omits.
      const normalizedSource =
        'members' in source && source['@type'] === 'sc:Collection'
          ? { ...source, manifests: undefined, collections: undefined }
          : source
      const parsedCollection = Collection.parse(normalizedSource)
      const items =
        parsedCollection.majorVersion === 2
          ? 'members' in source
            ? source.members
            : [
                ...((source.manifests as unknown[]) ?? []),
                ...((source.collections as unknown[]) ?? [])
              ]
          : source.items

      for (const value of (items as unknown[]) ?? []) {
        const item = resourceObject(value)
        const itemUrl = resourceUrl(item)
        const type = item['@type'] ?? item.type
        if (type === 'sc:Manifest' || type === 'Manifest') {
          manifests.add(itemUrl)
        } else {
          const hasItems = [
            'members',
            'manifests',
            'collections',
            'items'
          ].some((key) => key in item)
          await visit(itemUrl, hasItems ? item : undefined)
        }
      }

      if (parsedCollection.majorVersion === 2) {
        for (const key of ['first', 'next']) {
          if (source[key] !== undefined) await visit(pageUrl(source[key]))
        }
      }
    } catch (error) {
      throw new Error(
        `Could not read IIIF resource ${url}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error }
      )
    }
  }

  await visit(httpUrl(sourceUrl))
  return [...manifests]
}
