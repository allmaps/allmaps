import { generateChecksum, generateId } from '@allmaps/id'
import { fetchJson } from '@allmaps/stdlib'

import type { Manifest } from '@allmaps/iiif-parser'
import type { Source } from '../types/shared.js'

export async function fetchMaps(apiBaseUrl: string, source: Source) {
  const url = `${apiBaseUrl}/${source.type}s/${source.allmapsId}/maps`
  return await fetchJson(url)
}

export async function submitSource(
  apiBaseUrl: string,
  type: 'image' | 'manifest',
  uri: string,
  url: string,
  data: unknown
) {
  const endpoint = `${apiBaseUrl}/${type}s/${await generateId(uri)}`
  const response = await putSource(endpoint, url, data)
  if (!response.ok)
    throw new Error(`Import submission failed (${response.status})`)
}

async function putSource(
  apiUrl: string,
  url: string,
  sourceIiif: unknown,
  resolve = false
) {
  const checksum = await generateChecksum(sourceIiif)
  return fetch(resolve ? apiUrl + '/resolve' : apiUrl, {
    method: resolve ? 'POST' : 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, checksum })
  })
}

type ManifestRecord = {
  canvases: {
    uri: string
    images: { uri: string }[]
    imageServicesIndexed?: boolean
  }[]
}

function readManifestRecord(response: Response): Promise<ManifestRecord> {
  if (!response.ok)
    throw new Error(`Could not resolve manifest (${response.status})`)
  return response.json()
}

export async function fetchManifestRecord(
  apiBaseUrl: string,
  manifest: Manifest,
  sourceUrl = manifest.uri
): Promise<ManifestRecord> {
  const apiUrl = `${apiBaseUrl}/manifests/${await generateId(manifest.uri)}`
  const multiServiceCanvases = manifest.canvases.filter(
    (canvas) => canvas.image.serviceUris.length > 1
  )
  const response = await fetch(
    apiUrl,
    multiServiceCanvases.length ? { cache: 'no-store' } : undefined
  )
  // A new single-service manifest already identifies each image in its canvas.
  if (response.status === 404 && !multiServiceCanvases.length)
    return {
      canvases: manifest.canvases.map((canvas) => ({
        uri: canvas.uri,
        images: [{ uri: canvas.image.uri }]
      }))
    }
  if (response.status !== 404) {
    const record = await readManifestRecord(response)
    if (!multiServiceCanvases.length) return record
    const indexed = new Set(
      record.canvases
        .filter((canvas) => canvas.imageServicesIndexed)
        .map((canvas) => canvas.uri)
    )
    if (multiServiceCanvases.every((canvas) => indexed.has(canvas.uri)))
      return record
  }
  return readManifestRecord(
    await putSource(apiUrl, sourceUrl, manifest.source, true)
  )
}

export async function resolveEditorImage(
  apiBaseUrl: string,
  uri: string,
  signal?: AbortSignal
) {
  const url = `${uri}/info.json`
  const endpoint = `${apiBaseUrl}/images/${await generateId(uri)}`
  const response = await fetch(endpoint + '/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    signal
  })
  if (!response.ok) {
    const message = (await response.json().catch(() => undefined))?.error
    throw new Error(message ?? `Image resolution failed (${response.status})`)
  }
  return (await response.json()) as { uri: string; data: unknown }
}
