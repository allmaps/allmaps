import { generateId } from '@allmaps/id'
import { fetchJson } from '@allmaps/stdlib'

import { Image } from '@allmaps/iiif-parser'
import { superFetch } from './fetch.js'
import type { Source } from '../types/shared.js'

export async function fetchMaps(apiBaseUrl: string, source: Source) {
  const url = `${apiBaseUrl}/${source.type}s/${source.allmapsId}/maps`
  return await fetchJson(url)
}

type ImageRecord = { uri: string; hasEdits: boolean }

export async function lookupImage(
  apiBaseUrl: string,
  uri: string,
  signal?: AbortSignal
): Promise<ImageRecord | undefined> {
  const response = await fetch(
    `${apiBaseUrl}/images/${await generateId(uri)}`,
    { signal, cache: 'no-store' }
  )
  if (response.status === 404) return
  if (!response.ok) throw new Error(`Image lookup failed (${response.status})`)
  return response.json()
}

// Prefer the requested editing document when multiple services already have edits.
export async function readEditorImage(
  apiBaseUrl: string,
  requested: string,
  alternatives: readonly string[] = [],
  signal?: AbortSignal
) {
  const candidates = [...new Set([requested, ...alternatives])]
  const records = await Promise.all(
    candidates.map((uri) => lookupImage(apiBaseUrl, uri, signal))
  )
  const selected = records.find((record) => record?.hasEdits) ?? records[0]
  return readImageInfo(apiBaseUrl, requested, selected, signal)
}

export async function readImageInfo(
  apiBaseUrl: string,
  requested: string,
  selected: ImageRecord | undefined,
  signal?: AbortSignal
) {
  const uri = selected?.uri ?? requested
  async function read(uri: string) {
    try {
      return await superFetch(uri.replace(/\/$/, '') + '/info.json', { signal })
    } catch (error) {
      if (!selected || signal?.aborted) throw error
      const cached = await fetch(
        `${apiBaseUrl}/images/${await generateId(uri)}/info.json`,
        { signal }
      )
      if (!cached.ok) throw error
      return cached.json()
    }
  }
  let data = await read(uri)
  const declared = Image.parse(data).uri
  let canonical = selected?.hasEdits ? selected.uri : declared
  if (declared !== uri && !selected?.hasEdits) {
    canonical =
      (await lookupImage(apiBaseUrl, declared, signal))?.uri ?? declared
  }
  if (canonical !== uri) data = await read(canonical)
  return { uri: canonical, data }
}
