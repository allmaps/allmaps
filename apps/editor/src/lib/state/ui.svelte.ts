import { setContext, getContext } from 'svelte'
import { browser } from '$app/environment'

import { UiEvents, UiEventTarget } from '$lib/shared/ui-events.js'

import type { PickerProjection } from '@allmaps/ui/projections'

import type { Bbox, Point } from '@allmaps/types'

import type {
  AllmapsPluginId,
  ClickedItem,
  BasemapPresetItem,
  AllmapsPluginItem
} from '$lib/types/shared.js'

import type { UrlState } from '$lib/state/url.svelte.js'
import type { SourceState } from '$lib/state/source.svelte.js'

import type { searchParams } from '$lib/shared/params'

const UI_KEY = Symbol('ui')
const FIRST_USE_KEY = `${String(UI_KEY)}-first-use`
const MAP_GUIDE_OPEN_KEY = `${String(UI_KEY)}-map-guide-open`

type Modal =
  | 'command'
  | 'about'
  | 'annotation'
  | 'keyboard'
  | 'export'
  | 'editGcps'
  | 'editResourceMask'
type Popover = 'export' | 'geocoder' | 'info' | 'maps' | 'mapSettings'

type ModalOpen = Modal | undefined
type PopoverOpen = Popover | undefined

type GeoreferenceOptions = {
  syncViews: boolean
  warpedMapLayerOpacity: number
  renderMasks: boolean
  onlyRenderActiveMap: boolean
}

type ResultsOptions = {
  warpedMapLayerOpacity: number
  renderMasks: boolean
}

const basemapPresets: BasemapPresetItem[] = [
  {
    label: 'Protomaps',
    value: 'protomaps',
    type: 'protomaps',
    attribution:
      'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ, TomTom, Intermap, iPC, USGS, FAO, NPS, NRCAN, GeoBase, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), and the GIS User Community'
  },
  {
    label: 'ESRI World Topo',
    value: 'esri-world-topo',
    type: 'raster',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution:
      'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ, TomTom, Intermap, iPC, USGS, FAO, NPS, NRCAN, GeoBase, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), and the GIS User Community'
  },

  {
    label: 'Esri World Imagery',
    value: 'esri-world-imagery',
    type: 'raster',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    // TODO: also add https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/12/1340/2108
    attribution:
      'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community'
  },
  {
    label: 'OpenStreetMap',
    value: 'osm',
    type: 'raster',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: 'OpenStreetMap'
  }
]

const allmapsPlugins: AllmapsPluginItem[] = [
  {
    label: 'MapLibre GL',
    value: 'maplibre'
  },
  {
    label: 'Leaflet',
    value: 'leaflet'
  },
  {
    label: 'OpenLayers',
    value: 'openlayers'
  }
]

type ProjectionIndices = {
  fullText: ((query: string) => PickerProjection[]) | undefined
  bbox: ((bbox: Bbox) => PickerProjection[]) | undefined
}

export class UiState extends UiEventTarget {
  #urlState: UrlState<typeof searchParams>

  #firstUse = $state(true)
  #mapGuideOpen = $state(true)

  #sourceUrl = $state<string>()

  #modalOpen = $state<ModalOpen>()
  #popoverOpen = $state<PopoverOpen>()

  #retinaTiles = $state(true)

  #lastClickedItem = $state<ClickedItem>()

  #imagesScrollTop = $state(0)

  // Keep track of scroll position for collection items, store path + scrollTop
  // #collectionScrollTop = $state<SvelteMap<string, number>>(() => new Map())

  #lastBbox = $state<Bbox>()

  #projectionIndices = $state<ProjectionIndices>({
    fullText: undefined,
    bbox: undefined
  })

  #selectedAllmapsPluginId = $state<AllmapsPluginId>('maplibre')

  #georeferenceOptions = $state<GeoreferenceOptions>({
    syncViews: false,
    warpedMapLayerOpacity: 0,
    renderMasks: true,
    onlyRenderActiveMap: true
  })

  #resultsOptions = $state<ResultsOptions>({
    warpedMapLayerOpacity: 1,
    renderMasks: false
  })

  // Proxy objects for dynamic modal/popover access
  /**
   * Dynamic access to modal state. Use like: uiState.modalOpen.command = true
   * Available modals: command, about, annotation, keyboard, export, editGcps, editResourceMask
   */
  modalOpen: Record<Modal, boolean>

  /**
   * Dynamic access to popover state. Use like: uiState.popoverOpen.export = true
   * Available popovers: export, geocoder, info, maps, mapSettings
   */
  popoverOpen: Record<Popover, boolean>

  constructor(
    urlState: UrlState<typeof searchParams>,
    sourceState: SourceState
  ) {
    super()

    this.#urlState = urlState

    // Create proxy objects for modal and popover access
    this.modalOpen = new Proxy({} as Record<Modal, boolean>, {
      get: (target, prop: string | symbol) => {
        if (typeof prop === 'string') {
          return this.#getModalOpen(prop as Modal)
        }
        return undefined
      },
      set: (target, prop: string | symbol, value: boolean) => {
        if (typeof prop === 'string') {
          this.#setModalOpen(prop as Modal, value)
          return true
        }
        return false
      }
    })

    this.popoverOpen = new Proxy({} as Record<Popover, boolean>, {
      get: (target, prop: string | symbol) => {
        if (typeof prop === 'string') {
          return this.#getPopoverOpen(prop as Popover)
        }
        return undefined
      },
      set: (target, prop: string | symbol, value: boolean) => {
        if (typeof prop === 'string') {
          this.#setPopoverOpen(prop as Popover, value)
          return true
        }
        return false
      }
    })

    if (browser) {
      try {
        this.#firstUse = localStorage.getItem(FIRST_USE_KEY) !== 'false'
        this.#mapGuideOpen =
          localStorage.getItem(MAP_GUIDE_OPEN_KEY) !== 'false'
      } catch {
        console.warn('Error reading from localStorage')
      }
    }

    $effect(() => {
      // If source changes, close modals/popovers
      if (sourceState.source?.url !== this.#sourceUrl) {
        this.closeModalsAndPopovers()
        this.#sourceUrl = sourceState.source?.url
      }
    })
  }

  dispatchZoomToExtent() {
    this.dispatchEvent(new CustomEvent(UiEvents.ZOOM_TO_EXTENT))
  }

  dispatchToggleVisible(visible: boolean) {
    this.dispatchEvent(
      new CustomEvent(UiEvents.TOGGLE_VISIBLE, {
        detail: visible
      })
    )
  }

  dispatchToggleRenderMasks() {
    this.dispatchEvent(new CustomEvent(UiEvents.TOGGLE_RENDER_MASKS))
  }

  dispatchStartTour() {
    this.dispatchEvent(new CustomEvent(UiEvents.START_TOUR))
  }

  dispatchFitBbox(bbox: Bbox) {
    this.dispatchEvent(
      new CustomEvent<Bbox>(UiEvents.FIT_BBOX, {
        detail: bbox
      })
    )
  }

  dispatchSetCenter(center: Point) {
    this.dispatchEvent(
      new CustomEvent<Point>(UiEvents.SET_CENTER, {
        detail: center
      })
    )
  }

  get basemapPresets() {
    return basemapPresets
  }

  get basemapPreset(): BasemapPresetItem {
    const basemapPreset = this.basemapPresets.find(
      (preset) => preset.value === this.#urlState.params.basemapPresetId
    )

    if (basemapPreset) {
      return basemapPreset
    } else {
      return this.basemapPresets[0]
    }
  }

  get allmapsPlugins() {
    return allmapsPlugins
  }

  get selectedAllmapsPluginId() {
    return this.#selectedAllmapsPluginId
  }

  getSelectedAllmapsPlugin() {
    const selectedAllmapsPlugin = this.allmapsPlugins.find(
      (plugin) => plugin.value === this.#selectedAllmapsPluginId
    )

    if (selectedAllmapsPlugin) {
      return selectedAllmapsPlugin
    } else {
      return this.allmapsPlugins[0]
    }
  }

  set selectedAllmapsPluginId(selectedPluginId: AllmapsPluginId) {
    this.#selectedAllmapsPluginId = selectedPluginId
  }

  get firstUse() {
    return this.#firstUse
  }

  get mapGuideOpen() {
    return this.#mapGuideOpen
  }

  set mapGuideOpen(open: boolean) {
    this.#mapGuideOpen = open

    if (browser) {
      try {
        localStorage.setItem(MAP_GUIDE_OPEN_KEY, String(open))
      } catch {
        console.warn('Error writing to localStorage')
      }
    }
  }

  completeFirstUse() {
    this.#firstUse = false

    if (browser) {
      try {
        localStorage.setItem(FIRST_USE_KEY, 'false')
      } catch {
        console.warn('Error writing to localStorage')
      }
    }
  }

  #getModalOpen(modal: Modal) {
    return this.#modalOpen === modal
  }

  #setModalOpen(modal: Modal, open: boolean) {
    this.#modalOpen = open ? modal : undefined
  }

  get hasModalOpen() {
    return this.#modalOpen !== undefined
  }

  #getPopoverOpen(popover: Popover) {
    return this.#popoverOpen === popover
  }

  #setPopoverOpen(popover: Popover, open: boolean) {
    if (open) {
      this.#popoverOpen = popover
    } else if (this.#popoverOpen === popover) {
      this.#popoverOpen = undefined
    }
  }

  closeModalsAndPopovers() {
    this.#modalOpen = undefined
    this.#popoverOpen = undefined
  }

  get retinaTiles() {
    return this.#retinaTiles
  }

  set retinaTiles(retina: boolean) {
    this.#retinaTiles = retina
  }

  get lastClickedItem(): ClickedItem | undefined {
    return this.#lastClickedItem
  }

  set lastClickedItem(item: ClickedItem) {
    this.dispatchEvent(
      new CustomEvent<ClickedItem>(UiEvents.CLICKED_ITEM, {
        detail: item
      })
    )

    this.#lastClickedItem = item
  }

  get imagesScrollTop() {
    return this.#imagesScrollTop
  }

  set imagesScrollTop(value: number) {
    this.#imagesScrollTop = value
  }

  get lastBbox() {
    return this.#lastBbox
  }

  set lastBbox(bbox: Bbox | undefined) {
    this.#lastBbox = bbox
  }

  get projectionIndices() {
    return this.#projectionIndices
  }

  set projectionIndices(indices: ProjectionIndices) {
    this.#projectionIndices = indices
  }

  get georeferenceOptions() {
    return this.#georeferenceOptions
  }

  set georeferenceOptions(options: Partial<GeoreferenceOptions>) {
    this.#georeferenceOptions = { ...this.#georeferenceOptions, ...options }
  }

  get resultsOptions() {
    return this.#resultsOptions
  }

  set resultsOptions(options: Partial<ResultsOptions>) {
    this.#resultsOptions = { ...this.#resultsOptions, ...options }
  }
}

export function setUiState(
  urlState: UrlState<typeof searchParams>,
  sourceState: SourceState
) {
  return setContext(UI_KEY, new UiState(urlState, sourceState))
}

export function getUiState() {
  const uiState = getContext<ReturnType<typeof setUiState>>(UI_KEY)

  if (!uiState) {
    throw new Error('UiState is not set')
  }

  return uiState
}
