import { Collection } from '@allmaps/iiif-parser'
import { httpUrl, requestJson, requestText, type HttpOptions } from './http.ts'

export async function discoverManifestUrls(
  sourceUrl: string,
  options: HttpOptions = {}
): Promise<string[]> {
  const url = httpUrl(sourceUrl)
  try {
    const source = await requestJson(url, {}, options)
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
      throw new Error('Expected a IIIF resource object')
    }
    const resource = source as Record<string, unknown>
    const id = resource['@id'] ?? resource.id
    if (typeof id !== 'string') throw new Error('Missing IIIF resource URL')
    httpUrl(id)
    // A single manifest may be just a reference, without any canvases.
    const type = resource['@type'] ?? resource.type
    if (type === 'Manifest' || type === 'sc:Manifest') return [url]

    const collection = Collection.parse(source)
    await collection.fetchAllItems({
      sourceUrl: url,
      fetchManifests: false,
      fetchFn: async (input) =>
        new Response(await requestText(httpUrl(String(input)), {}, options))
    })
    const urls = collection.manifests.map((manifest) => httpUrl(manifest.uri))
    return [...new Set(urls)]
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    throw new Error(`Could not read IIIF resource ${url}: ${message}`, {
      cause
    })
  }
}
