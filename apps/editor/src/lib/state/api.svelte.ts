import { setContext, getContext } from 'svelte'

import { validateGeoreferencedMap } from '@allmaps/annotation'

import { fetchMaps } from '$lib/shared/api.js'

import type { GeoreferencedMap } from '@allmaps/annotation'

import type { GeoreferencedMapsByImageId, Source } from '$lib/types/shared.js'
import type { SourceState } from '$lib/state/source.svelte.js'

const API_KEY = Symbol('api')

export class ApiState {
  #apiBaseUrl: string

  #lastSourceUrl: string | undefined

  #maps: GeoreferencedMap[] = $state([])

  #fetched = $state(false)

  #mapsByImageId = $derived.by(() => {
    const mapsByImageId: GeoreferencedMapsByImageId = {}

    this.#maps.forEach((map) => {
      if (!mapsByImageId[map.resource.id]) {
        mapsByImageId[map.resource.id] = []
      }

      mapsByImageId[map.resource.id].push(map)
    })

    return mapsByImageId
  })

  constructor(apiBaseUrl: string, sourceState: SourceState) {
    this.#apiBaseUrl = apiBaseUrl

    $effect(() => {
      if (
        sourceState.source &&
        this.#lastSourceUrl !== sourceState.source?.url &&
        (sourceState.source.type === 'manifest' ||
          sourceState.source.type === 'image')
      ) {
        this.#loadMaps(sourceState.source)
      }

      this.#lastSourceUrl = sourceState.source?.url
    })
  }

  async #loadMaps(source: Source) {
    try {
      this.#maps = await this.#fetchMaps(source)
    } catch {
      this.#maps = []
    } finally {
      this.#fetched = true
    }
  }

  async #fetchMaps(source: Source) {
    const fetchedMaps = await fetchMaps(this.#apiBaseUrl, source)
    const mapOrMaps = validateGeoreferencedMap(fetchedMaps)

    if (Array.isArray(mapOrMaps)) {
      return mapOrMaps
    } else {
      return [mapOrMaps]
    }
  }

  get maps() {
    return this.#maps
  }

  get mapsByImageId() {
    return this.#mapsByImageId
  }

  get fetched() {
    return this.#fetched
  }
}

export function setApiState(apiBaseUrl: string, sourceState: SourceState) {
  return setContext(API_KEY, new ApiState(apiBaseUrl, sourceState))
}

export function getApiState() {
  const apiState = getContext<ReturnType<typeof setApiState>>(API_KEY)

  if (!apiState) {
    throw new Error('ApiState is not set')
  }

  return apiState
}
