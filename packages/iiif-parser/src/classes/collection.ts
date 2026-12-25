import { z } from 'zod'

import {
  Collection2Schema,
  Collection3Schema,
  CollectionSchema
} from '../schemas/iiif.js'

import { EmbeddedCollection2Schema } from '../schemas/presentation.2.js'
import { EmbeddedCollection3Schema } from '../schemas/presentation.3.js'

import { EmbeddedManifest, Manifest } from './manifest.js'
import type { Image, EmbeddedImage } from './image.js'
import type { Canvas } from './canvas.js'

import type {
  LanguageString,
  MajorVersion,
  FetchNextItemOptions,
  FetchNextItemResults,
  Metadata,
  NavDate,
  NavPlace,
  Thumbnail,
  SeeAlso,
  Summary,
  RequiredStatement,
  Provider,
  Annotations,
  Homepage,
  Rendering,
  ParseOptions,
  ConstructorOptions
} from '../lib/types.js'

import {
  parseVersion2String,
  parseVersion3String,
  parseVersion2Metadata,
  parseVersion3Metadata,
  parseVersion2Attribution,
  parseVersion2Thumbnail,
  parseVersion2Rendering,
  parseVersion2Related
} from '../lib/convert.js'

type CollectionType = z.infer<typeof CollectionSchema>
type EmbeddedCollectionType =
  | z.infer<typeof EmbeddedCollection2Schema>
  | z.infer<typeof EmbeddedCollection3Schema>

const CollectionTypeString = 'collection'

export class EmbeddedCollection {
  uri: string
  type: typeof CollectionTypeString = CollectionTypeString
  majorVersion: MajorVersion

  label?: LanguageString
  description?: LanguageString
  metadata?: Metadata
  navDate?: NavDate
  navPlace?: NavPlace
  thumbnail?: Thumbnail

  embedded = true

  constructor(parsedCollection: CollectionType | EmbeddedCollectionType) {
    if ('@type' in parsedCollection) {
      // IIIF Presentation API 2.0

      this.uri = parsedCollection['@id']
      this.majorVersion = 2

      this.label = parseVersion2String(parsedCollection.label)
      this.description = parseVersion2String(parsedCollection.description)
      this.metadata = parseVersion2Metadata(parsedCollection.metadata)
      this.thumbnail = parseVersion2Thumbnail(parsedCollection.thumbnail)
      this.navDate = parsedCollection.navDate
      this.navPlace = parsedCollection.navPlace
    } else if ('type' in parsedCollection) {
      // IIIF Presentation API 3.0

      this.uri = parsedCollection.id
      this.majorVersion = 3

      this.label = parseVersion3String(parsedCollection.label)
      this.description = parseVersion3String(parsedCollection.description)
      this.metadata = parseVersion3Metadata(parsedCollection.metadata)
      this.navDate = parsedCollection.navDate
      this.navPlace = parsedCollection.navPlace
      this.thumbnail = parsedCollection.thumbnail
    } else {
      // TODO: improve error message
      throw new Error('Unsupported Collection')
    }
  }

  /**
   * Parses a IIIF Collection and returns a [Collection](#new-collectionparsedcollection-options) containing the parsed version
   * @param iiifCollection - Source data of IIIF Collection
   * @param majorVersion - IIIF API version of Collection. If not provided, it will be determined automatically
   * @returns Parsed IIIF Collection
   * @static
   */
  static parse(iiifCollection: unknown, options?: Partial<ParseOptions>) {
    const { majorVersion, keepSource } = options || {}

    let parsedCollection

    if (majorVersion === 2) {
      parsedCollection = Collection2Schema.parse(iiifCollection)
    } else if (majorVersion === 3) {
      parsedCollection = Collection3Schema.parse(iiifCollection)
    } else {
      parsedCollection = CollectionSchema.parse(iiifCollection)
    }

    return new Collection(
      parsedCollection,
      keepSource ? { source: iiifCollection } : {}
    )
  }
}

/**
 * Parsed IIIF Collection
 *
 * @property uri - URI of Collection
 * @property label - Label of Collection
 * @property items - Items in Collection
 * @property majorVersion - IIIF API version of Collection
 * @property type - Resource type, equals 'collection'
 */
export class Collection extends EmbeddedCollection {
  source?: unknown
  #pageUrls: string[] = []
  #loadedPageUrls = new Set<string>()

  items: (Collection | EmbeddedCollection | Manifest | EmbeddedManifest)[] = []

  embedded = false

  homepage?: Homepage
  rendering?: Rendering
  seeAlso?: SeeAlso
  summary?: Summary
  requiredStatement?: RequiredStatement
  rights?: string
  provider?: Provider

  annotations?: Annotations

  constructor(
    parsedCollection: CollectionType,
    options?: Partial<ConstructorOptions>
  ) {
    super(parsedCollection)

    this.source = options?.source

    if ('@type' in parsedCollection) {
      // IIIF Presentation API 2.0

      this.requiredStatement = parseVersion2Attribution(
        parsedCollection.attribution
      )

      this.rendering = parseVersion2Rendering(parsedCollection.rendering)
      this.homepage = parseVersion2Related(parsedCollection.related)
      this.rights = parsedCollection.license?.[0]

      // Pop first before next, including when a page points back to the first.
      if (parsedCollection.next) this.#pageUrls.push(parsedCollection.next)
      if (parsedCollection.first) this.#pageUrls.push(parsedCollection.first)
    } else if ('type' in parsedCollection) {
      // IIIF Presentation API 3.0

      this.homepage = parsedCollection.homepage
      this.rendering = parsedCollection.rendering
      this.seeAlso = parsedCollection.seeAlso
      this.summary = parsedCollection.summary
      this.requiredStatement = parsedCollection.requiredStatement
      this.rights = parsedCollection.rights
      this.provider = parsedCollection.provider

      this.annotations = parsedCollection.annotations
    }

    // Only the current level goes through Zod and the constructor at once.
    // Embedded references stay unfetched until fetchAllItems is called.
    const pending: [Collection, CollectionType][] = [[this, parsedCollection]]
    while (pending.length) {
      const [parent, source] = pending.pop()!
      if ('@type' in source) {
        // Presentation 2 members supersede both legacy lists, even when empty.
        const items = source.members ?? [
          ...(source.manifests ?? []),
          ...(source.collections ?? [])
        ]
        for (const item of items) {
          if (item['@type'] === 'sc:Manifest') {
            parent.items.push(new EmbeddedManifest(item))
          } else if (
            item.members != null ||
            item.manifests != null ||
            item.collections != null ||
            item.first != null ||
            item.next != null
          ) {
            const parsed = Collection2Schema.parse(item)
            const child = new Collection({ ...parsed, members: [] })
            parent.items.push(child)
            pending.push([child, parsed])
          } else {
            parent.items.push(
              new EmbeddedCollection(EmbeddedCollection2Schema.parse(item))
            )
          }
        }
      } else {
        for (const item of source.items) {
          if (item.type === 'Manifest') {
            parent.items.push(new EmbeddedManifest(item))
          } else if (item.items != null) {
            const parsed = Collection3Schema.parse(item)
            const child = new Collection({ ...parsed, items: [] })
            parent.items.push(child)
            pending.push([child, parsed])
          } else {
            parent.items.push(
              new EmbeddedCollection(EmbeddedCollection3Schema.parse(item))
            )
          }
        }
      }
    }
  }

  /**
   * Parses a IIIF Collection and returns a [Collection](#new-collectionparsedcollection-options) containing the parsed version
   * @param iiifCollection - Source data of IIIF Collection
   * @param majorVersion - IIIF API version of Collection. If not provided, it will be determined automatically
   * @returns Parsed IIIF Collection
   */
  static parse(iiifCollection: unknown, options?: Partial<ParseOptions>) {
    const { majorVersion, keepSource } = options || {}

    let parsedCollection

    if (majorVersion === 2) {
      parsedCollection = Collection2Schema.parse(iiifCollection)
    } else if (majorVersion === 3) {
      parsedCollection = Collection3Schema.parse(iiifCollection)
    } else {
      parsedCollection = CollectionSchema.parse(iiifCollection)
    }

    return new Collection(
      parsedCollection,
      keepSource
        ? {
            source: iiifCollection
          }
        : {}
    )
  }

  /** Distinct manifests in document order, including references in loaded subcollections. */
  get manifests(): (Manifest | EmbeddedManifest)[] {
    const manifests = new Map<string, Manifest | EmbeddedManifest>()
    const stack = [this.items.values()]
    while (stack.length) {
      const next = stack[stack.length - 1].next()
      if (next.done) {
        stack.pop()
      } else if (next.value instanceof Collection) {
        stack.push(next.value.items.values())
      } else if (next.value.type === 'manifest') {
        const manifest = next.value
        if (!manifests.has(manifest.uri) || manifest instanceof Manifest) {
          manifests.set(manifest.uri, manifest)
        }
      }
    }
    return [...manifests.values()]
  }

  get canvases(): Canvas[] {
    const initialValue: Canvas[] = []

    return this.items.reduce((canvases, item) => {
      if (item instanceof Manifest) {
        return [...canvases, ...item.canvases]
      } else if (item instanceof EmbeddedManifest) {
        return canvases
      } else if (item instanceof Collection) {
        return [...canvases, ...item.canvases]
      }

      return canvases
    }, initialValue)
  }

  get images(): (Image | EmbeddedImage)[] {
    return this.canvases.map((canvas) => canvas.image)
  }

  async #fetchCollection(uri: string, fetchFn: typeof fetch) {
    try {
      const response = await fetchFn(uri)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return Collection.parse(await response.json(), {
        keepSource: this.source !== undefined
      })
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') throw cause
      throw new Error(`Could not read IIIF collection ${uri}`, { cause })
    }
  }

  async fetchItemWithIndex(index: number, fetchFn = fetch) {
    const item = this.items[index]

    if (item.type === 'manifest' && item.embedded === true) {
      const manifestUri = item.uri
      const iiifManifest = await fetchFn(manifestUri).then((response) =>
        response.json()
      )

      const newParsedManifest = Manifest.parse(iiifManifest, {
        keepSource: this.source !== undefined
      })

      this.items[index] = newParsedManifest
    } else if (item.type === 'collection' && item.embedded === true) {
      this.items[index] = await this.#fetchCollection(item.uri, fetchFn)
    }

    return this.items[index]
  }

  async fetchItemWithId(id: string, fetchFn = fetch) {
    const index = this.items.findIndex((item) => item.uri === id)
    if (index >= 0) {
      return await this.fetchItemWithIndex(index, fetchFn)
    }
  }

  getItemAtPath(path: number[]) {
    let parsedIiif:
      Collection | EmbeddedCollection | Manifest | EmbeddedManifest | Canvas =
      this as Collection

    for (const index of path) {
      if ('items' in parsedIiif) {
        parsedIiif = parsedIiif.items[index]
      } else if ('canvases' in parsedIiif) {
        parsedIiif = parsedIiif.canvases[index] as Canvas
      } else {
        return undefined
      }

      // If we navigated to an invalid index, return undefined
      if (!parsedIiif) {
        return undefined
      }
    }

    return parsedIiif
  }

  async fetchUntilPath(path: number[]) {
    let parsedCollection = this as Collection
    for (const index of path) {
      const item = parsedCollection.items[index]
      if (item && item.embedded === true) {
        await parsedCollection.fetchItemWithIndex(index)
      }

      if (parsedCollection.items[index] instanceof Collection) {
        parsedCollection = parsedCollection.items[index]
      } else {
        break
      }
    }
  }

  /**
   * Fetch linked items in depth-first order. Use `fetchManifests: false` to
   * load collections and their pages without downloading individual manifests.
   * Read the resulting references from `collection.manifests`.
   * @param options - Choose which resources to fetch, the maximum depth and a custom fetch function.
   * @returns Fetched items with their depth and parent.
   */
  async fetchAllItems(
    options?: Partial<FetchNextItemOptions>
  ): Promise<FetchNextItemResults<Collection | Manifest | Image>[]> {
    const results: FetchNextItemResults<Collection | Manifest | Image>[] = []

    for await (const next of this.fetchNextItem(options)) {
      results.push(next)
    }

    return results
  }

  async *fetchNextItem(
    options?: Partial<FetchNextItemOptions>,
    depth = 0
  ): AsyncGenerator<
    FetchNextItemResults<Collection | Manifest | Image>,
    void,
    void
  > {
    const {
      fetchFn = globalThis.fetch,
      maxDepth = Infinity,
      fetchCollections = true,
      fetchManifests = true,
      fetchImages = false,
      sourceUrl
    } = options ?? {}
    if (Number.isNaN(maxDepth) || depth >= maxDepth) return

    const visited = new Set([this.uri])
    if (sourceUrl) visited.add(sourceUrl)
    // Keep one cursor per level. Linked collections can be very deep.
    const stack: { collection: Collection; index: number }[] = [
      { collection: this, index: 0 }
    ]
    while (stack.length) {
      const frame = stack[stack.length - 1]
      const { collection, index } = frame
      const itemDepth = depth + stack.length
      if (index >= collection.items.length) {
        // Pages extend the current list without adding a level of nesting.
        const url = fetchCollections && collection.#pageUrls.at(-1)
        if (!url) {
          stack.pop()
          continue
        }
        if (visited.has(url) || collection.#loadedPageUrls.has(url)) {
          collection.#pageUrls.pop()
          continue
        }
        const page = await collection.#fetchCollection(url, fetchFn)
        // Another traversal may have advanced the page list during the fetch.
        if (collection.#pageUrls.at(-1) !== url) continue
        collection.#pageUrls.pop()
        if (
          !visited.has(page.uri) &&
          !collection.#loadedPageUrls.has(page.uri)
        ) {
          visited.add(page.uri)
          collection.#loadedPageUrls.add(page.uri)
          for (const item of page.items) collection.items.push(item)
          collection.#pageUrls.push(...page.#pageUrls)
        }
        collection.#loadedPageUrls.add(url)
        visited.add(url)
        continue
      }

      frame.index++
      let item = collection.items[index]
      if (item.type === 'collection') {
        if (!fetchCollections || visited.has(item.uri)) continue
        visited.add(item.uri)
      } else if (item.embedded && !fetchManifests) {
        continue
      }

      if (item.embedded) {
        const uri = item.uri
        item = await collection.fetchItemWithIndex(index, fetchFn)
        if (item instanceof Collection && item.uri !== uri) {
          if (visited.has(item.uri)) continue
          visited.add(item.uri)
        }
        if (item instanceof Collection || item instanceof Manifest) {
          yield {
            item,
            depth: itemDepth,
            parent: { uri: collection.uri, type: collection.type }
          }
        }
      }

      if (itemDepth >= maxDepth) continue
      if (item instanceof Collection) {
        stack.push({ collection: item, index: 0 })
      } else if (item instanceof Manifest && fetchImages) {
        yield* item.fetchNextItem(fetchFn, itemDepth + 1)
      }
    }
  }
}
