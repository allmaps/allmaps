import { describe, expect, test, vi } from 'vitest'

import { discoverManifestUrls } from '../src/lib/import/discovery.ts'

const root = 'https://iiif.example/collection'
const child = `${root}/child`
const manifest = 'https://iiif.example/manifest'
const manifest2 = `${manifest}/2`

function reference2(id: string, type = 'sc:Manifest') {
  return { '@id': id, '@type': type }
}

function collection2(id: string, extra: Record<string, unknown> = {}) {
  return { ...reference2(id, 'sc:Collection'), ...extra }
}

function reference3(id: string, type = 'Manifest') {
  return { id, type }
}

function collection3(id: string, items: unknown[]) {
  return { ...reference3(id, 'Collection'), items }
}

function fetchResources(resources: Record<string, unknown>) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    expect(init?.headers).toBeUndefined()
    if (!(String(input) in resources))
      throw new Error(`Unexpected fetch: ${input}`)
    return Response.json(resources[String(input)])
  })
}

describe('collection discovery', () => {
  test('collects flat IIIF 2 manifest references without downloading manifests', async () => {
    const fetchFn = fetchResources({
      [root]: collection2(root, {
        manifests: [reference2(manifest), reference2(manifest2)]
      })
    })
    expect(await discoverManifestUrls(root, { fetchFn })).toEqual([
      manifest,
      manifest2
    ])
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  test('walks referenced and embedded IIIF 3 collections, deduplicating and stopping cycles', async () => {
    const embedded = `${root}/embedded`
    const fetchFn = fetchResources({
      [root]: collection3(root, [
        reference3(manifest),
        reference3(child, 'Collection'),
        collection3(embedded, [reference3(manifest2)])
      ]),
      [child]: collection3(child, [
        reference3(root, 'Collection'),
        reference3(manifest),
        reference3(embedded, 'Collection')
      ]),
      [embedded]: collection3(embedded, [reference3(manifest2)])
    })
    expect(await discoverManifestUrls(root, { fetchFn })).toEqual([
      manifest,
      manifest2
    ])
    expect(fetchFn).toHaveBeenCalledTimes(3)
  })

  test('uses embedded IIIF 2 collections and legacy collection references', async () => {
    const fetchFn = fetchResources({
      [root]: collection2(root, {
        collections: [
          collection2(child, { manifests: [reference2(manifest)] })
        ],
        manifests: [reference2(manifest2)]
      })
    })
    expect(await discoverManifestUrls(root, { fetchFn })).toEqual([
      manifest2,
      manifest
    ])
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  test('prefers IIIF 2 members over both legacy lists, including empty members', async () => {
    const fetchFn = fetchResources({
      [root]: collection2(root, {
        members: [reference2(manifest)],
        manifests: [reference2(manifest2)],
        collections: [reference2(child, 'sc:Collection')]
      })
    })
    expect(await discoverManifestUrls(root, { fetchFn })).toEqual([manifest])
    expect(
      await discoverManifestUrls(root, {
        fetchFn: fetchResources({
          [root]: collection2(root, {
            members: [],
            manifests: [reference2(manifest)]
          })
        })
      })
    ).toEqual([])
  })

  test('follows IIIF 2 first/next paging with both string and object links', async () => {
    const second = `${root}/second`
    const fetchFn = fetchResources({
      [root]: collection2(root, { first: child }),
      [child]: collection2(child, {
        manifests: [reference2(manifest)],
        next: reference2(second, 'sc:Collection'),
        within: root
      }),
      [second]: collection2(second, {
        manifests: [reference2(manifest2), reference2(manifest)],
        next: child
      })
    })
    expect(await discoverManifestUrls(root, { fetchFn })).toEqual([
      manifest,
      manifest2
    ])
    expect(fetchFn).toHaveBeenCalledTimes(3)
  })

  test('handles a redirected collection ID without traversing it twice', async () => {
    const fetchFn = fetchResources({
      [root]: collection3(child, [
        reference3(child, 'Collection'),
        reference3(manifest)
      ])
    })
    expect(await discoverManifestUrls(root, { fetchFn })).toEqual([manifest])
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  test('reports failing nested collections with their URL', async () => {
    const fetchFn = fetchResources({
      [root]: collection3(root, [reference3(child, 'Collection')]),
      [child]: { invalid: true }
    })
    await expect(discoverManifestUrls(root, { fetchFn })).rejects.toThrow(child)
  })

  test('rejects invalid item types and non-HTTP URLs', async () => {
    await expect(
      discoverManifestUrls(root, {
        fetchFn: fetchResources({
          [root]: collection3(root, [reference3(manifest, 'Image')])
        })
      })
    ).rejects.toThrow('Could not read IIIF resource')
    await expect(
      discoverManifestUrls('file:///tmp/collection')
    ).rejects.toThrow('HTTP(S)')
  })
})
