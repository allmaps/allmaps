import { afterEach, expect, test, vi } from 'vitest'
import { prepareIiifImport, readResource } from '../src/lib/iiif-import.js'
import { importIiif } from '../src/lib/iiif-import.remote.js'
import { restFetch } from '../src/lib/server/rest.js'
import type { z } from 'zod'

vi.mock('$app/server', () => ({
  command:
    (schema: z.ZodType, handler: (data: unknown) => unknown) =>
    (input: unknown) =>
      handler(schema.parse(input)),
  getRequestEvent: () => ({
    locals: { getConsoleSession: async () => ({ user: { id: 'member' } }) }
  })
}))
vi.mock('../src/lib/server/rest.js', () => ({ restFetch: vi.fn() }))

const base = 'https://maps.example/'
const manifest = { type: 'Manifest', id: base + 'a' }
const root = {
  type: 'Collection',
  id: base,
  items: [manifest, { type: 'Collection', id: base + 'child' }]
}
const signal = new AbortController().signal
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

test('discovers nested URLs from a dropped collection without refetching it or its manifests', async () => {
  const fetch = vi.fn(async () =>
    Response.json({
      ...root,
      id: base + 'child',
      items: [
        manifest,
        { ...manifest, id: base + 'b' },
        { type: 'Collection', id: base }
      ]
    })
  )
  vi.stubGlobal('fetch', fetch)
  const document = await readResource(
    new File([JSON.stringify(root)], 'maps.json'),
    signal
  )
  expect(await prepareIiifImport(document, signal)).toEqual({
    type: 'Collection',
    urls: [manifest.id, base + 'b']
  })
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    base + 'child',
    expect.objectContaining({ credentials: 'omit' })
  )
  expect(restFetch).not.toHaveBeenCalled()
})

test('cancels a nested request without continuing to the next collection', async () => {
  const controller = new AbortController()
  const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    controller.abort()
    init?.signal?.throwIfAborted()
    throw new Error('Missing cancellation signal')
  })
  vi.stubGlobal('fetch', fetch)
  await expect(
    prepareIiifImport(
      {
        ...root,
        items: [...root.items, { type: 'Collection', id: base + 'later' }]
      },
      controller.signal
    )
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('rejects empty collections and unreadable child collections before upload', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 404 }))
  )
  await expect(
    prepareIiifImport({ ...root, items: [] }, signal)
  ).rejects.toThrow('No manifests')
  await expect(prepareIiifImport(root, signal)).rejects.toThrow(base + 'child')
  expect(restFetch).not.toHaveBeenCalled()
})

test('accepts a manifest file or URL and an image service information document', async () => {
  const document = { ...manifest, items: [] }
  expect(await prepareIiifImport(document, signal)).toMatchObject({
    type: 'Manifest',
    urls: [manifest.id]
  })
  expect(
    await prepareIiifImport(document, signal, base + 'alias')
  ).toMatchObject({ urls: [base + 'alias'] })
  const image = {
    '@context': 'http://iiif.io/api/image/2/context.json',
    '@id': base + 'service',
    protocol: 'http://iiif.io/api/image',
    width: 2000,
    height: 1000,
    profile: ['http://iiif.io/api/image/2/level2.json']
  }
  expect(await prepareIiifImport(image, signal)).toEqual({
    type: 'Image',
    urls: [base + 'service'],
    width: 2000,
    height: 1000
  })
})

test('submits organization manifests and global images to the existing REST routes', async () => {
  const organizationId = 'c0ffee1234567890'
  const urls = [manifest.id, base + 'b']
  expect(
    await importIiif({ organizationId, resource: 'manifests', urls })
  ).toBe(2)
  expect(restFetch).toHaveBeenCalledWith(
    '/organizations/' + organizationId + '/manifests',
    { method: 'POST', json: urls.map((url) => ({ url })) }
  )
  await importIiif({ resource: 'images', urls: [base] })
  expect(restFetch).toHaveBeenCalledWith('/images', {
    method: 'POST',
    json: [{ url: base }]
  })
})

test('refuses invalid URLs and organization IDs before contacting REST', () => {
  for (const input of [
    { urls: ['file:///image'] },
    { urls: ['https://user@maps.example'] },
    { organizationId: '../wrong', urls: [base] },
    { urls: [] }
  ]) {
    expect(() => importIiif({ ...input, resource: 'images' })).toThrow()
  }
  expect(restFetch).not.toHaveBeenCalled()
})
