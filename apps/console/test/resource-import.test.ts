import { afterEach, expect, test, vi } from 'vitest'
import annotation from '../../../packages/annotation/examples/annotation.example.json'
import { IIIF_BATCH_SIZE } from '../src/lib/iiif-import.js'
import { MAP_IMPORT_FILE_LIMIT } from '../src/lib/map-import.js'
import {
  nextIiifBatch,
  prepareResourceImport
} from '../src/lib/resource-import.js'

const base = 'https://maps.example/'
const manifest = { type: 'Manifest', id: base + 'a', items: [] }
const other = { ...manifest, id: base + 'b' }
const image = {
  '@context': 'http://iiif.io/api/image/2/context.json',
  '@id': base + 'service',
  protocol: 'http://iiif.io/api/image',
  width: 2000,
  height: 1000,
  profile: ['http://iiif.io/api/image/2/level2.json']
}
const signal = new AbortController().signal

function file(...records: unknown[]) {
  return new File(
    [records.map((record) => JSON.stringify(record)).join('\n')],
    'maps.ndjson'
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

test('groups mixed resources, following collections and deduplicating across lines', async () => {
  const child = { type: 'Collection', id: base + 'child' }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ ...child, items: [manifest, other] }))
  )
  const collection = { type: 'Collection', id: base, items: [child] }
  const changed = structuredClone(annotation)
  changed.target.selector.value = changed.target.selector.value.replace(
    '117,120',
    '118,120'
  )
  const page = { type: 'AnnotationPage', items: [annotation, changed] }
  const result = await prepareResourceImport(
    file(image, manifest, annotation, collection, image, page),
    signal,
    true
  )
  expect(result.iiif).toEqual([
    { resource: 'manifests', url: manifest.id },
    { resource: 'manifests', url: other.id },
    { resource: 'images', url: image['@id'] }
  ])
  expect(result.images).toHaveLength(1)
  expect(result.images[0].maps).toHaveLength(2)
  expect(nextIiifBatch(result.iiif, 0)).toEqual({
    resource: 'manifests',
    urls: [manifest.id, other.id]
  })
  expect(nextIiifBatch(result.iiif, 2)).toEqual({
    resource: 'images',
    urls: [image['@id']]
  })
})

test.each([
  ['feed.NDJSON?download=1', 'text/plain'],
  ['feed.jsonl', 'application/json'],
  ['download', 'application/x-ndjson; charset=UTF-8']
])(
  'uses the manifest identifier even for a single record at %s',
  async (path, type) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify(manifest), {
            headers: { 'content-type': type }
          })
      )
    )
    const result = await prepareResourceImport(base + path, signal, false)
    expect(result.iiif).toEqual([{ resource: 'manifests', url: manifest.id }])
  }
)

test('detects unlabelled feeds but keeps the URL of an ordinary JSON manifest', async () => {
  const alias = base + 'alias'
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(manifest, null, 2)))
      .mockResolvedValueOnce(new Response(await file(manifest, other).text()))
  )
  const single = await prepareResourceImport(alias, signal, false)
  expect(single.single).toMatchObject({ type: 'Manifest', urls: [alias] })
  const feed = await prepareResourceImport(alias, signal, false)
  expect(feed.iiif.map(({ url }) => url)).toEqual([manifest.id, other.id])
})

test('reports physical line numbers for malformed JSON and invalid resources', async () => {
  const text = '\r\n' + JSON.stringify(manifest) + '\r\n   \r\n'
  await expect(
    prepareResourceImport(new File([text + '{'], 'data.jsonl'), signal, false)
  ).rejects.toThrow('Invalid JSON on line 4.')
  await expect(
    prepareResourceImport(file(manifest, {}), signal, false)
  ).rejects.toThrow('Line 2: Expected a IIIF resource')
  await expect(
    prepareResourceImport(file(manifest, { type: 'Annotation' }), signal, true)
  ).rejects.toThrow('Line 2:')
  await expect(
    prepareResourceImport(file(manifest, annotation), signal, false)
  ).rejects.toThrow('Line 2: Only Allmaps admins')
  await expect(prepareResourceImport(file(), signal, false)).rejects.toThrow(
    'no records'
  )
})

test('respects batch size and resumes after the last confirmed batch', async () => {
  const records = Array.from({ length: IIIF_BATCH_SIZE + 1 }, (_, index) => ({
    ...manifest,
    id: base + index
  }))
  const result = await prepareResourceImport(
    file(...records, image),
    signal,
    false
  )
  expect(nextIiifBatch(result.iiif, 0).urls).toHaveLength(IIIF_BATCH_SIZE)
  expect(nextIiifBatch(result.iiif, IIIF_BATCH_SIZE)).toEqual({
    resource: 'manifests',
    urls: [base + IIIF_BATCH_SIZE]
  })
})

test('enforces the same byte limit for URL imports and honors cancellation', async () => {
  const fetch = vi.fn(
    async () => new Response(' '.repeat(MAP_IMPORT_FILE_LIMIT + 1))
  )
  vi.stubGlobal('fetch', fetch)
  await expect(
    prepareResourceImport(base + 'feed.ndjson', signal, false)
  ).rejects.toThrow('25 MiB')
  await expect(
    prepareResourceImport(base + 'feed.ndjson', AbortSignal.abort(), false)
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('rejects oversized local files before reading them', async () => {
  const source = new File(
    [new Uint8Array(MAP_IMPORT_FILE_LIMIT + 1)],
    'maps.json'
  )
  const read = vi.spyOn(source, 'text')
  await expect(prepareResourceImport(source, signal, false)).rejects.toThrow(
    '25 MiB'
  )
  expect(read).not.toHaveBeenCalled()
})

test.each(['URL', 'linked collection'])(
  'cancels a %s download as soon as the combined chunks exceed the limit',
  async (kind) => {
    const cancel = vi.fn()
    const chunks = [
      new Uint8Array(MAP_IMPORT_FILE_LIMIT - 1),
      new Uint8Array(2)
    ]
    const stream = new ReadableStream(
      {
        pull(controller) {
          const chunk = chunks.shift()
          if (chunk) controller.enqueue(chunk)
          else controller.close()
        },
        cancel
      },
      { highWaterMark: 0 }
    )
    vi.stubGlobal('fetch', async () => new Response(stream))
    const child = { type: 'Collection', id: base + 'child' }
    const source =
      kind === 'URL'
        ? child.id
        : file({ type: 'Collection', id: base, items: [child] })

    await expect(prepareResourceImport(source, signal, false)).rejects.toThrow(
      '25 MiB'
    )
    expect(cancel).toHaveBeenCalledTimes(1)
  }
)

test('accepts exactly 25 MiB and decodes UTF-8 across chunks', async () => {
  const id = base + 'café'
  const bytes = new TextEncoder().encode(JSON.stringify({ ...manifest, id }))
  const split = bytes.indexOf(0xc3) + 1
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, split))
      controller.enqueue(bytes.subarray(split))
      controller.enqueue(
        new Uint8Array(MAP_IMPORT_FILE_LIMIT - bytes.length).fill(32)
      )
      controller.close()
    }
  })
  vi.stubGlobal('fetch', async () => new Response(stream))
  const result = await prepareResourceImport(
    base + 'feed.ndjson',
    signal,
    false
  )
  expect(result.iiif).toEqual([{ resource: 'manifests', url: id }])
})
