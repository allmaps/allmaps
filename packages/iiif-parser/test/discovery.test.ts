import { expect, test, vi } from 'vitest'
import { Collection, IIIF, Manifest } from '../src/index.js'

const base = 'https://example.org/'
const reference = (id: string) => ({ id: base + id, type: 'Collection' })
const manifest = (id: string) => ({ id: base + id, type: 'Manifest' })

test('collects unique manifest references in order without loading them', async () => {
  const collection = Collection.parse({
    ...reference('root'),
    items: [
      manifest('a'),
      { ...reference('inline'), items: [reference('child'), manifest('b')] },
      reference('child'),
      manifest('c')
    ]
  })
  const fetchFn = vi.fn(async () =>
    Response.json({
      ...reference('child'),
      items: [manifest('a'), manifest('d'), reference('root')]
    })
  )
  const ids = () => collection.manifests.map((item) => item.uri)
  expect(ids()).toEqual([base + 'a', base + 'b', base + 'c'])
  await collection.fetchAllItems({ fetchFn, fetchManifests: false })
  expect(fetchFn).toHaveBeenCalledExactlyOnceWith(base + 'child')
  expect(ids()).toEqual([base + 'a', base + 'd', base + 'b', base + 'c'])
})

test('traverses inline children, respects depth limits and skips back edges', async () => {
  const collection = Collection.parse({
    ...reference('root'),
    items: [{ ...reference('inline'), items: [reference('child')] }]
  })
  const fetchFn = vi.fn(async () =>
    Response.json({
      ...reference('child'),
      items: [reference('alias'), reference('root'), manifest('a')]
    })
  )
  const options = { fetchFn, fetchManifests: false, sourceUrl: base + 'alias' }
  await collection.fetchAllItems({ ...options, maxDepth: 1 })
  expect(fetchFn).not.toHaveBeenCalled()
  const items = await collection.fetchAllItems(options)
  expect(items.map(({ depth }) => depth)).toEqual([2])
  expect(collection.manifests.map(({ uri }) => uri)).toEqual([base + 'a'])
  await collection.fetchAllItems(options)
  expect(fetchFn).toHaveBeenCalledExactlyOnceWith(base + 'child')
})

test('follows Presentation 2 page links once at the same depth and prefers members', async () => {
  const root = { '@type': 'sc:Collection', '@id': base + 'root' }
  const item = { '@type': 'sc:Manifest', '@id': base + 'a' }
  const collection = Collection.parse({
    ...root,
    members: [],
    manifests: [item],
    first: base + 'page1'
  })
  const fetchFn = vi.fn(async (url: RequestInfo | URL) =>
    Response.json({
      ...root,
      '@id': String(url),
      members: [item],
      next:
        String(url) === base + 'page1'
          ? { '@id': base + 'page2' }
          : base + 'page1'
    })
  )
  expect(collection.manifests).toEqual([])
  const options = { fetchFn, fetchManifests: false, maxDepth: 1 }
  await collection.fetchAllItems({ ...options, fetchCollections: false })
  expect(fetchFn).not.toHaveBeenCalled()
  await collection.fetchAllItems(options)
  await collection.fetchAllItems(options)
  expect(fetchFn.mock.calls.flat()).toEqual([base + 'page1', base + 'page2'])
  expect(collection.manifests.map(({ uri }) => uri)).toEqual([base + 'a'])
})

function collectionPage(id: string, item: string, next?: string) {
  return Response.json({
    '@id': base + id,
    '@type': 'sc:Collection',
    members: [{ '@id': base + item, '@type': 'sc:Manifest' }],
    next: next && base + next
  })
}

test('retries a failed page without appending a loaded page again by URL or ID', async () => {
  const collection = Collection.parse({
    '@id': base + 'root',
    '@type': 'sc:Collection',
    members: [],
    first: base + 'page1',
    next: base + 'alias'
  })
  let failOnce = true
  const fetchFn = vi.fn(async (url: RequestInfo | URL) => {
    if (url !== base + 'page2') return collectionPage('one', 'a', 'page2')
    if (failOnce) {
      failOnce = false
      return new Response(null, { status: 503 })
    }
    return collectionPage('two', 'b', 'page1')
  })
  const options = { fetchFn, fetchManifests: false }
  const ids = () => collection.items.map((item) => item.uri)

  await expect(collection.fetchAllItems(options)).rejects.toThrow('page2')
  expect(ids()).toEqual([base + 'a'])
  await collection.fetchAllItems(options)
  expect(ids()).toEqual([base + 'a', base + 'b'])
  expect(fetchFn.mock.calls.flat()).toEqual([
    base + 'page1',
    base + 'page2',
    base + 'page2',
    base + 'alias'
  ])
})

test('overlapping traversals append each page once without dropping the next link', async () => {
  const collection = Collection.parse({
    '@id': base + 'root',
    '@type': 'sc:Collection',
    members: [],
    first: base + 'page1'
  })
  const fetchFn = async (url: RequestInfo | URL) =>
    String(url) === base + 'page1'
      ? collectionPage('page1', 'a', 'page2')
      : collectionPage('page2', 'b')
  const options = { fetchFn, fetchManifests: false }

  await Promise.all([
    collection.fetchAllItems(options),
    collection.fetchAllItems(options)
  ])
  expect(collection.items.map((item) => item.uri)).toEqual([
    base + 'a',
    base + 'b'
  ])
})

test('returns the loaded manifest when a duplicate reference also exists', async () => {
  const collection = Collection.parse({
    ...reference('root'),
    items: [manifest('a'), manifest('a')]
  })
  await collection.fetchItemWithIndex(1, async () =>
    Response.json({ ...manifest('a'), items: [] })
  )
  expect(collection.manifests).toHaveLength(1)
  expect(collection.manifests[0]).toBeInstanceOf(Manifest)
})

test.each([2, 3])(
  'parses deeply nested inline Presentation %i collections without recursion',
  async (version) => {
    let item: unknown =
      version === 2
        ? { '@id': base + 'a', '@type': 'sc:Manifest' }
        : manifest('a')
    for (let i = 0; i < 2000; i++) {
      item =
        version === 2
          ? { '@id': base + i, '@type': 'sc:Collection', members: [item] }
          : { ...reference(String(i)), items: [item] }
    }
    const collection = IIIF.parse(item)
    if (collection.type !== 'collection') throw new Error('Expected collection')
    const fetchFn = vi.fn<typeof fetch>()
    await collection.fetchAllItems({ fetchManifests: false, fetchFn })
    expect(fetchFn).not.toHaveBeenCalled()
    expect(collection.manifests.map(({ uri }) => uri)).toEqual([base + 'a'])
  }
)

test('walks a long chain of linked collections once, including a cycle', async () => {
  const count = 2000
  const collection = Collection.parse({
    ...reference('0'),
    items: [reference('1')]
  })
  let requests = 0
  await collection.fetchAllItems({
    fetchManifests: false,
    fetchFn: async (url) => {
      requests++
      if (requests > count) throw new Error('Repeated request')
      return Response.json({
        type: 'Collection',
        id: String(url),
        items: [
          manifest('manifest/' + requests),
          reference(requests === count ? '0' : String(requests + 1))
        ]
      })
    }
  })
  expect(requests).toBe(count)
  expect(collection.manifests).toHaveLength(count)
})
