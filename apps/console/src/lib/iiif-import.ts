import { Collection, IIIF } from '@allmaps/iiif-parser'
import {
  MAP_IMPORT_FILE_LIMIT,
  MAP_IMPORT_FILE_LIMIT_LABEL
} from './map-import.js'

export const IIIF_BATCH_SIZE = 50

export type IiifImport =
  | { type: 'Collection'; urls: string[] }
  | { type: 'Manifest'; urls: string[]; canvases: number }
  | { type: 'Image'; urls: string[]; width: number; height: number }

export function isResourceUrl(value: string) {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return (
    ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  )
}

const ndjsonTypes = [
  'application/x-ndjson',
  'application/ndjson',
  'application/jsonl',
  'application/x-jsonl',
  'application/jsonlines',
  'application/x-jsonlines'
]

export const importFileTypes = [
  '.json',
  '.jsonld',
  '.ndjson',
  '.jsonl',
  'application/json',
  'application/ld+json',
  ...ndjsonTypes
]

function isNdjson(path: string, type: string | null) {
  return (
    /\.(ndjson|jsonl)$/i.test(path) ||
    ndjsonTypes.includes(type?.split(';')[0].trim().toLowerCase() ?? '')
  )
}

class ImportSizeError extends Error {
  constructor() {
    super('Choose a document up to ' + MAP_IMPORT_FILE_LIMIT_LABEL + '.')
  }
}

async function readResponseText(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) return ''

  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return text + decoder.decode()
      size += value.byteLength
      if (size > MAP_IMPORT_FILE_LIMIT) {
        await reader.cancel()
        throw new ImportSizeError()
      }
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
}

async function readSource(source: File | string, signal: AbortSignal) {
  signal.throwIfAborted()
  let text: string
  let ndjson: boolean
  if (typeof source === 'string') {
    if (!isResourceUrl(source)) throw new Error('Invalid resource URL')
    try {
      const response = await fetch(source, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)])
      })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      ndjson =
        isNdjson(
          new URL(source).pathname,
          response.headers.get('content-type')
        ) ||
        (response.redirected && isNdjson(new URL(response.url).pathname, null))
      text = await readResponseText(response)
    } catch (cause) {
      signal.throwIfAborted()
      if (cause instanceof ImportSizeError) throw cause
      throw new Error(
        'Could not read ' +
          source +
          '. Check the URL and whether the server allows browser access.',
        { cause }
      )
    }
  } else {
    if (source.size > MAP_IMPORT_FILE_LIMIT) throw new ImportSizeError()
    ndjson = isNdjson(source.name, source.type)
    text = await source.text()
  }
  signal.throwIfAborted()
  return { text, ndjson }
}

export async function readResource(
  source: File | string,
  signal: AbortSignal
): Promise<unknown> {
  const { text } = await readSource(source, signal)
  return JSON.parse(text)
}

type ImportRecord = { document: unknown; line?: number }

function* parseRecords(text: string, ndjson: boolean): Generator<ImportRecord> {
  if (!ndjson) {
    try {
      yield { document: JSON.parse(text) }
      return
    } catch (cause) {
      // Some download endpoints serve NDJSON as plain text with no extension.
      if (!/^\s*\{[^\n]*\}[ \t\r]*\n/.test(text))
        throw new Error('This document contains invalid JSON.', { cause })
    }
  }
  let found = false
  let line = 0
  for (const [value] of text.matchAll(/[^\n]*\n|[^\n]+$/g)) {
    line++
    if (!value.trim()) continue
    found = true
    try {
      yield { document: JSON.parse(value), line }
    } catch (cause) {
      throw new Error(`Invalid JSON on line ${line}.`, { cause })
    }
  }
  if (!found) throw new Error('This file contains no records.')
}

export async function readImportRecords(
  source: File | string,
  signal: AbortSignal
) {
  const { text, ndjson } = await readSource(source, signal)
  return parseRecords(text, ndjson)
}

export async function prepareIiifImport(
  document: unknown,
  signal: AbortSignal,
  sourceUrl?: string
): Promise<IiifImport> {
  if (!document || typeof document !== 'object')
    throw new Error('Expected a IIIF resource.')
  const type =
    '@type' in document
      ? document['@type']
      : 'type' in document
        ? document.type
        : undefined
  const id =
    '@id' in document
      ? document['@id']
      : 'id' in document
        ? document.id
        : undefined
  if (typeof id !== 'string' || !isResourceUrl(id))
    throw new Error(
      'Expected a IIIF resource with an HTTP or HTTPS identifier.'
    )
  if (type === 'Collection' || type === 'sc:Collection') {
    const collection = Collection.parse(document)
    try {
      await collection.fetchAllItems({
        sourceUrl,
        fetchManifests: false,
        fetchFn: async (input) => {
          const { text } = await readSource(String(input), signal)
          return new Response(text)
        }
      })
    } catch (error) {
      if (error instanceof Error && error.cause instanceof ImportSizeError) {
        throw new Error(error.message + '. ' + error.cause.message, {
          cause: error
        })
      }
      throw error
    }
    const urls = collection.manifests.map(({ uri }) => {
      if (!isResourceUrl(uri)) throw new Error('Invalid manifest URL')
      return new URL(uri).href
    })
    if (!urls.length) throw new Error('No manifests found in this collection.')
    return { type: 'Collection', urls }
  }
  try {
    const resource = IIIF.parse(document)
    if (resource.type === 'image')
      return {
        type: 'Image',
        urls: [resource.uri],
        width: resource.width,
        height: resource.height
      }
    if (resource.type === 'manifest')
      return {
        type: 'Manifest',
        urls: [sourceUrl ?? resource.uri],
        canvases: resource.canvases.length
      }
  } catch (cause) {
    throw new Error(
      'Expected a IIIF Collection, Manifest or image info.json.',
      { cause }
    )
  }
  throw new Error('Unsupported IIIF resource.')
}
