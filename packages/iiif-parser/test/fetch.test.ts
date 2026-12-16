import { afterEach, describe, expect, test, vi } from 'vitest'

import { Collection, Manifest } from '../src/index.js'

describe('Test fetching embedded collections and manifests', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  test('uses the provided fetchFn for embedded manifests and collections', async () => {
    const globalFetch = vi.fn(() => {
      throw new Error('unexpected global fetch')
    })
    vi.stubGlobal('fetch', globalFetch)

    const requested: string[] = []
    const payloads: Record<string, unknown> = {
      'https://example.org/manifest': {
        '@context': 'http://iiif.io/api/presentation/3/context.json',
        id: 'https://example.org/manifest',
        type: 'Manifest',
        label: { en: ['Manifest'] },
        items: []
      },
      'https://example.org/subcollection': {
        '@context': 'http://iiif.io/api/presentation/3/context.json',
        id: 'https://example.org/subcollection',
        type: 'Collection',
        label: { en: ['Subcollection'] },
        items: []
      }
    }

    const fetchFn: typeof fetch = async (input) => {
      const url = String(input)
      requested.push(url)
      return new Response(JSON.stringify(payloads[url]), {
        headers: { 'content-type': 'application/json' }
      })
    }

    const collection = Collection.parse({
      '@context': 'http://iiif.io/api/presentation/3/context.json',
      id: 'https://example.org/collection',
      type: 'Collection',
      label: { en: ['Collection'] },
      items: [
        {
          id: 'https://example.org/manifest',
          type: 'Manifest',
          label: { en: ['Manifest'] }
        },
        {
          id: 'https://example.org/subcollection',
          type: 'Collection',
          label: { en: ['Subcollection'] }
        }
      ]
    })

    const items: unknown[] = []
    for await (const next of collection.fetchNextItem({
      fetchFn,
      maxDepth: 2,
      fetchManifests: true,
      fetchCollections: true
    })) {
      items.push(next.item)
    }

    expect(requested).toEqual([
      'https://example.org/manifest',
      'https://example.org/subcollection'
    ])
    expect(globalFetch).not.toHaveBeenCalled()
    expect(items).toHaveLength(2)
    expect(items[0]).toBeInstanceOf(Manifest)
    expect(items[1]).toBeInstanceOf(Collection)
  })

  test('uses the current global fetch for embedded items when no fetchFn is provided', async () => {
    const requested: string[] = []
    const globalFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      requested.push(url)
      return new Response(
        JSON.stringify({
          '@context': 'http://iiif.io/api/presentation/3/context.json',
          id: url,
          type: 'Manifest',
          label: { en: ['Manifest'] },
          items: []
        }),
        { headers: { 'content-type': 'application/json' } }
      )
    })
    vi.stubGlobal('fetch', globalFetch)

    const collection = Collection.parse({
      '@context': 'http://iiif.io/api/presentation/3/context.json',
      id: 'https://example.org/collection',
      type: 'Collection',
      label: { en: ['Collection'] },
      items: [
        {
          id: 'https://example.org/manifest',
          type: 'Manifest',
          label: { en: ['Manifest'] }
        }
      ]
    })

    const items: unknown[] = []
    for await (const next of collection.fetchNextItem({
      maxDepth: 1,
      fetchManifests: true
    })) {
      items.push(next.item)
    }

    expect(requested).toEqual(['https://example.org/manifest'])
    expect(globalFetch).toHaveBeenCalledTimes(1)
    expect(items).toHaveLength(1)
    expect(items[0]).toBeInstanceOf(Manifest)
  })
})
