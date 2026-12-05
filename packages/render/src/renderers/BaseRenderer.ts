import {
  bboxToCenter,
  computeBbox,
  squaredDistance,
  intersectBboxes,
  bboxToRectangle,
  doBboxesIntersect,
  mergeOptions,
  mergePartialOptions,
  getAffineTransformScale,
  affineTransformPoints,
  invertAffineTransform
} from '@allmaps/stdlib'
import { isEqualProjection } from '@allmaps/project'

import { TileCache } from '../tilecache/TileCache.js'
import { WarpedMapList } from '../maps/WarpedMapList.js'
import { FetchableTile } from '../tilecache/FetchableTile.js'

import {
  WarpedMapErrorEvent,
  WarpedMapEvent,
  WarpedMapEventType
} from '../shared/events.js'
import {
  getTileZoomLevelForScale,
  computeTilesCoveringRingAtTileZoomLevel,
  getTilesAtScaleFactor,
  getTileZoomLevelResolution,
  squaredDistanceTileToPoint,
  getTileResolution
} from '../shared/tiles.js'

import type { Rectangle, Size, Tile } from '@allmaps/types'

import type { Viewport } from '../viewport/Viewport.js'
import type { WarpedMap, WarpedMapWithImage } from '../maps/WarpedMap.js'
import type {
  CacheableTileFactory,
  BaseRenderOptions,
  MapPruneInfo,
  GetWarpedMapOptions,
  AnimationOptions,
  SpecificBaseRenderOptions,
  SpritesInfo,
  Sprite,
  WarpedMapListOptions,
  BatchMapResult,
  BatchOptions,
  GetWarpedMapOptionKeys
} from '../shared/types.js'

/**
 * Abstract base class for renderers
 */
export abstract class BaseRenderer<W extends WarpedMap, D> extends EventTarget {
  DEFAULT_SPECIFIC_BASE_RENDER_OPTIONS: SpecificBaseRenderOptions<W>

  destroyed = false

  warpedMapList: WarpedMapList<W>
  tileCache: TileCache<D>
  spritesTileCache: TileCache<D>

  previousVisibleMapsInList: Set<string> = new Set()
  visibleMapsInList: Set<string> = new Set()
  mapsInPreviousViewport: Set<string> = new Set()
  mapsInViewport: Set<string> = new Set()
  mapsWithFetchableTilesForPreviousViewport: Set<string> = new Set()
  mapsWithFetchableTilesForViewport: Set<string> = new Set()
  mapsWithRequestedTilesForViewport: Set<string> = new Set()
  protected viewport: Viewport | undefined

  options: BaseRenderOptions<W>

  #boundMapTileLoaded = this.mapTileLoaded.bind(this)
  #boundMapTileDeleted = this.mapTileDeleted.bind(this)
  #boundImageLoaded = this.imageLoaded.bind(this)
  #boundImageInfoFetchError = this.imageInfoFetchError.bind(this)
  #boundError = this.error.bind(this)
  #boundWarpedMapAdded = this.warpedMapAdded.bind(this)
  #boundWarpedMapRemoved = this.warpedMapRemoved.bind(this)
  #boundPrepareChange = this.prepareChange.bind(this)
  #boundAnimatedChange = this.animatedChange.bind(this)
  #boundImmediateChange = this.immediateChange.bind(this)

  constructor(
    cacheableTileFactory: CacheableTileFactory<D>,
    options?: Partial<BaseRenderOptions<W>>
  ) {
    super()

    // TODO: move defaults for tunable options here
    this.DEFAULT_SPECIFIC_BASE_RENDER_OPTIONS = {
      anticipateInteraction: false,

      // These buffers should be in growing order
      requestViewportBufferRatio: 1.2,
      // requestViewportBufferRatio being more than 1 takes care of imperfections
      // related to forward and backward TPS transform not being identical
      overviewRequestViewportBufferRatio: 8,
      pruneViewportBufferRatio: 8,
      overviewPruneViewportBufferRatio: 16,

      // 0 = no correction, -1 = sharper, +1 = less sharp
      // Normal has more effect on smaller scale factors
      // Log2 (i.e. per zoomlevel) has equal effect on all scale factors
      scaleFactorCorrection: 0,
      log2ScaleFactorCorrection: -0.5,

      spritesMaxHigherLog2ScaleFactorDiff: Infinity,
      spritesMaxLowerLog2ScaleFactorDiff: 1,

      maxTotalOverviewResolutionRatio: 50
    }

    this.options = mergeOptions(
      this.DEFAULT_SPECIFIC_BASE_RENDER_OPTIONS,
      options
    )

    if (this.options.warpedMapList) {
      const warpedMapList = this.options.warpedMapList
      warpedMapList.setListOptions(this.options)
      this.warpedMapList = warpedMapList
    } else {
      this.warpedMapList = new WarpedMapList(options)
    }
    this.tileCache = new TileCache(cacheableTileFactory, options)
    this.spritesTileCache = new TileCache(
      cacheableTileFactory,
      mergePartialOptions(options, { tileCacheForSprites: this.tileCache })
    )
  }

  /**
   * Parses an annotation and adds its georeferenced map to this renderer's warped map list
   *
   * @param annotation - Annotation
   * @param mapOptions - Map options
   * @param batchOptions - Batch options
   * @returns Batch results of the maps that were added
   */
  addGeoreferenceAnnotation(
    annotation: unknown,
    mapOptions?: Partial<GetWarpedMapOptions<W>>,
    batchOptions?: Partial<BatchOptions>
  ) {
    return this.warpedMapList.addGeoreferenceAnnotation(
      annotation,
      mapOptions,
      batchOptions
    )
  }

  /**
   * Removes a Georeference Annotation
   *
   * @param annotation - Georeference Annotation
   * @param batchOptions - Batch options
   * @returns Batch results of the maps that were removed
   */
  removeGeoreferenceAnnotation(
    annotation: unknown,
    batchOptions?: Partial<BatchOptions>
  ): BatchMapResult[] {
    return this.warpedMapList.removeGeoreferenceAnnotation(
      annotation,
      batchOptions
    )
  }

  /**
   * Adds a georeferenced map to this renderer's warped map list
   *
   * @param georeferencedMap - Georeferenced Map
   * @param mapOptions - Map options
   * @returns Map ID of the map that was added
   */
  addGeoreferencedMap(
    georeferencedMap: unknown,
    mapOptions?: Partial<GetWarpedMapOptions<W>>
  ) {
    return this.warpedMapList.addGeoreferencedMap(georeferencedMap, mapOptions)
  }

  /**
   * Adds georeferenced maps
   *
   * @param georeferencedMaps - Georeferenced Maps
   * @param mapOptions - Map options
   * @param batchOptions - Batch options
   * @returns Batch resuls of the maps that were added
   */
  addGeoreferencedMaps(
    georeferencedMaps: unknown,
    mapOptions?: Partial<GetWarpedMapOptions<W>>,
    batchOptions?: Partial<BatchOptions>
  ): BatchMapResult[] {
    return this.warpedMapList.addGeoreferencedMaps(
      georeferencedMaps,
      mapOptions,
      batchOptions
    )
  }

  async addSprites(sprites: Sprite[], imageUrl: string, imageSize: Size) {
    const spritesInfo: SpritesInfo = { sprites, imageUrl, imageSize }
    const width = spritesInfo.imageSize[0]
    const height = spritesInfo.imageSize[1]

    const tile: Tile = {
      column: 0,
      row: 0,
      tileZoomLevel: {
        scaleFactor: 1, // Unused
        width,
        height,
        originalWidth: 0, // Unused
        originalHeight: 0, // Unused
        columns: 1,
        rows: 1
      },
      imageSize: spritesInfo.imageSize
    }

    const warpedMapsByResourceId: Map<string, WarpedMapWithImage[]> = new Map()
    for (const warpedMap of this.warpedMapList.getWarpedMaps()) {
      if (!warpedMap.hasImage()) {
        await warpedMap.loadImage(this.warpedMapList.imagesById)
      }

      if (!warpedMap.hasImage()) {
        break // Make TS happy
      }

      const resourceId = warpedMap.georeferencedMap.resource.id
      if (!warpedMapsByResourceId.has(resourceId)) {
        warpedMapsByResourceId.set(resourceId, [])
      }
      warpedMapsByResourceId
        .get(warpedMap.georeferencedMap.resource.id)
        ?.push(warpedMap)
    }

    const promise = new Promise((resolve) => {
      this.spritesTileCache.addEventListener(
        WarpedMapEventType.MAPTILESLOADEDFROMSPRITES,
        resolve,
        { once: true }
      )
    })

    this.spritesTileCache.requestFetchableTiles([
      new FetchableTile(tile, spritesInfo.imageUrl, spritesInfo.imageUrl, {
        spritesInfo,
        warpedMapsByResourceId
      })
    ])

    return promise
  }

  /**
   * Get the viewport
   */
  getViewport(): Viewport | undefined {
    return this.viewport
  }

  /**
   * Get the default options of the renderer and list
   */
  getDefaultOptions(): BaseRenderOptions<W> & GetWarpedMapOptions<W> {
    return mergeOptions(
      this.DEFAULT_SPECIFIC_BASE_RENDER_OPTIONS,
      this.warpedMapList.getDefaultOptions()
    )
  }

  /**
   * Get the default options of a map
   *
   * These come from the default option settings for WebGL2WarpedMaps and the map's georeferenced map properties
   *
   * @param mapId - Map ID for which the options apply
   */
  getMapDefaultOptions(mapId: string): GetWarpedMapOptions<W> | undefined {
    return this.warpedMapList.getMapDefaultOptions(mapId)
  }

  /**
   * Get the render and list options
   */
  getOptions(): Partial<BaseRenderOptions<W>> {
    return mergePartialOptions(this.options, this.warpedMapList.getOptions())
  }

  /**
   * Get the map-specific options of a map
   *
   * @param mapId - Map ID for which the options apply
   */
  getMapMapOptions(mapId: string): Partial<GetWarpedMapOptions<W>> | undefined {
    return this.warpedMapList.getMapMapOptions(mapId)
  }

  /**
   * Get the options of a map
   *
   * These options are the result of merging the default, georeferenced map,
   * list and map-specific options of that map.
   *
   * @param mapId - Map ID for which the options apply
   */
  getMapOptions(mapId: string): GetWarpedMapOptions<W> | undefined {
    return this.warpedMapList.getMapOptions(mapId)
  }

  /**
   * Set the options
   *
   * @param options - Options to set
   */
  setOptions(options?: Partial<BaseRenderOptions<W>>): void {
    this.options = mergeOptions(this.options, options)
    this.tileCache.setOptions(options)
    this.warpedMapList.setOptions(options)
  }

  /**
   * Set the list options
   *
   * @param listOptions - List options to set
   * @param animationOptions - Animation options
   */
  setListOptions(
    listOptions?: Partial<WarpedMapListOptions<W>>,
    animationOptions?: Partial<AnimationOptions>
  ): void {
    this.warpedMapList.setListOptions(listOptions, animationOptions)
  }

  /**
   * Set the map-specific options of the specified maps
   *
   * Useful when map-specific options are changed for multiple maps at once,
   * but only one animation should be fired.
   *
   * @param mapIds - Map IDs of the maps whose options to set
   * @param mapsOptions - Map-specific options to apply to each of those maps
   * @param animationOptions - Animation options
   */
  setMapsOptions(
    mapIds: string[],
    mapsOptions?: Partial<GetWarpedMapOptions<W>>,
    animationOptions?: Partial<AnimationOptions>
  ): void
  /**
   * Set the map-specific options of all maps using a per-map callback
   *
   * Useful when map-specific options are changed for multiple maps at once
   * (with possibly different options for different maps), but only one animation should be fired.
   *
   * The callback receives each map's ID and returns the options to apply,
   * or `undefined` to leave that map unchanged.
   *
   * @param mapsOptionsCallbackFn - Callback returning the options to apply for a given map
   * @param animationOptions - Animation options
   */
  setMapsOptions(
    mapsOptionsCallbackFn: (
      mapId: string
    ) => Partial<GetWarpedMapOptions<W>> | undefined,
    animationOptions?: Partial<AnimationOptions>
  ): void
  /**
   * Combined signature of the overloads above.
   * It exists because the forwarding code passes a union that matches neither documented overload
   * @hidden
   */
  setMapsOptions(
    firstArgument:
      | string[]
      | ((mapId: string) => Partial<GetWarpedMapOptions<W>> | undefined),
    secondArgument?:
      Partial<GetWarpedMapOptions<W>> | Partial<AnimationOptions>,
    thirdArgument?: Partial<AnimationOptions>
  ): void
  setMapsOptions(
    firstArgument:
      | string[]
      | ((mapId: string) => Partial<GetWarpedMapOptions<W>> | undefined),
    secondArgument?:
      Partial<GetWarpedMapOptions<W>> | Partial<AnimationOptions>,
    thirdArgument?: Partial<AnimationOptions>
  ): void {
    this.warpedMapList.setMapsOptions(
      firstArgument,
      secondArgument,
      thirdArgument
    )
  }

  /**
   * Set the map-specific options of the specified maps, and the list options
   *
   * Useful when map-specific options are changed for multiple maps at once,
   * together with the list options, but only one animation should be fired.
   *
   * @param mapIds - IDs of the maps whose options to set
   * @param mapsOptions - Map-specific options to apply to each of those maps
   * @param listOptions - List options to apply
   * @param animationOptions - Animation options
   */
  setMapsAndListOptions(
    mapIds: string[],
    mapsOptions?: Partial<GetWarpedMapOptions<W>>,
    listOptions?: Partial<WarpedMapListOptions<W>>,
    animationOptions?: Partial<AnimationOptions>
  ): void
  /**
   * Set the map-specific options of all maps using a per-map callback, and the list options
   *
   * Useful when map-specific options are changed for multiple maps at once (with possibly different options for different maps),
   * together with the list options, but only one animation should be fired.
   *
   * The callback receives each map's ID and returns the options to apply,
   * or `undefined` to leave that map unchanged.
   *
   * @param mapsOptionsCallbackFn - Callback returning the options to apply for a given map
   * @param listOptions - List options to apply
   * @param animationOptions - Animation options
   */
  setMapsAndListOptions(
    mapsOptionsCallbackFn: (
      mapId: string
    ) => Partial<GetWarpedMapOptions<W>> | undefined,
    listOptions?: Partial<WarpedMapListOptions<W>>,
    animationOptions?: Partial<AnimationOptions>
  ): void
  setMapsAndListOptions(
    mapsOptionsCallbackFn: (
      mapId: string
    ) => Partial<GetWarpedMapOptions<W>> | undefined,
    listOptions?: Partial<WarpedMapListOptions<W>>,
    animationOptions?: Partial<AnimationOptions>
  ): void
  /**
   * Combined signature of the overloads above.
   * It exists because the forwarding code passes a union that matches neither documented overload
   * @hidden
   */
  setMapsAndListOptions(
    firstArgument:
      | string[]
      | ((mapId: string) => Partial<GetWarpedMapOptions<W>> | undefined),
    secondArgument?:
      Partial<GetWarpedMapOptions<W>> | Partial<WarpedMapListOptions<W>>,
    thirdArgument?:
      Partial<WarpedMapListOptions<W>> | Partial<AnimationOptions>,
    fourthArgument?: Partial<AnimationOptions>
  ): void
  setMapsAndListOptions(
    firstArgument:
      | string[]
      | ((mapId: string) => Partial<GetWarpedMapOptions<W>> | undefined),
    secondArgument?:
      Partial<GetWarpedMapOptions<W>> | Partial<WarpedMapListOptions<W>>,
    thirdArgument?:
      Partial<WarpedMapListOptions<W>> | Partial<AnimationOptions>,
    fourthArgument?: Partial<AnimationOptions>
  ): void {
    this.warpedMapList.setMapsAndListOptions(
      firstArgument,
      secondArgument,
      thirdArgument,
      fourthArgument
    )
  }

  /**
   * Reset the list options
   *
   * Undefined option keys reset all options
   *
   * @param listOptionKeys - Keys of the list options to reset
   * @param animationOptions - Animation options
   */
  resetListOptions(
    listOptionKeys?: Array<keyof WarpedMapListOptions<W>>,
    animationOptions?: Partial<AnimationOptions>
  ) {
    this.warpedMapList.resetListOptions(listOptionKeys, animationOptions)
  }

  /**
   * Reset the map-specific options of the specified maps
   *
   * Omitting `mapsOptionKeys` resets all options; passing an empty array resets none.
   *
   * @param mapIds - IDs of the maps whose options to reset
   * @param mapsOptionKeys - Keys of the options to reset
   * @param animationOptions - Animation options
   */
  resetMapsOptions(
    mapIds: string[],
    mapsOptionKeys?: GetWarpedMapOptionKeys<W>,
    animationOptions?: Partial<AnimationOptions>
  ): void
  /**
   * Reset the map-specific options of all maps using a per-map callback
   *
   * The callback receives each map's ID and returns the keys to reset for that map.
   * Returning `undefined` from the callback resets all options for that map, returning an empty array resets none.
   *
   * @param mapsOptionKeysCallbackFn - Callback returning the option keys to reset for a given map
   * @param animationOptions - Animation options
   */
  resetMapsOptions(
    mapsOptionKeysCallbackFn: (
      mapId: string
    ) => GetWarpedMapOptionKeys<W> | undefined,
    animationOptions?: Partial<AnimationOptions>
  ): void
  /**
   * Combined signature of the overloads above.
   * It exists because the forwarding code passes a union that matches neither documented overload
   * @hidden
   */
  resetMapsOptions(
    firstArgument?:
      string[] | ((mapId: string) => GetWarpedMapOptionKeys<W> | undefined),
    secondArgument?: GetWarpedMapOptionKeys<W> | Partial<AnimationOptions>,
    thirdArgument?: Partial<AnimationOptions>
  ): void
  resetMapsOptions(
    firstArgument?:
      string[] | ((mapId: string) => GetWarpedMapOptionKeys<W> | undefined),
    secondArgument?: GetWarpedMapOptionKeys<W> | Partial<AnimationOptions>,
    thirdArgument?: Partial<AnimationOptions>
  ): void {
    this.warpedMapList.resetMapsOptions(
      firstArgument,
      secondArgument,
      thirdArgument
    )
  }

  /**
   * Reset the map-specific options of the specified maps, and the list options
   *
   * Omitting `mapsOptionKeys` or `listOptionKeys` resets all options for that scope;
   * passing an empty array resets none.
   *
   * @param mapIds - IDs of the maps whose options to reset
   * @param mapsOptionKeys - Keys of the map-specific options to reset
   * @param listOptionKeys - Keys of the list options to reset
   * @param animationOptions - Animation options
   */
  resetMapsAndListOptions(
    mapIds: string[],
    mapsOptionKeys?: GetWarpedMapOptionKeys<W>,
    listOptionKeys?: Array<keyof WarpedMapListOptions<W>>,
    animationOptions?: Partial<AnimationOptions>
  ): void
  /**
   * Reset the map-specific options of all maps using a per-map callback, and the list options
   *
   * The callback receives each map's ID and returns the keys to reset for that map.
   * Returning `undefined` from the callback resets all options for that map, returning an empty array resets none.
   * Omitting `listOptionKeys` resets all list options.
   *
   * @param mapsOptionKeysCallbackFn - Callback returning the option keys to reset for a given map
   * @param listOptionKeys - Keys of the list options to reset
   * @param animationOptions - Animation options
   */
  resetMapsAndListOptions(
    mapsOptionKeysCallbackFn: (
      mapId: string
    ) => GetWarpedMapOptionKeys<W> | undefined,
    listOptionKeys?: Array<keyof WarpedMapListOptions<W>>,
    animationOptions?: Partial<AnimationOptions>
  ): void
  /**
   * Combined signature of the overloads above.
   * It exists because the forwarding code passes a union that matches neither documented overload
   * @hidden
   */
  resetMapsAndListOptions(
    firstArgument?:
      string[] | ((mapId: string) => GetWarpedMapOptionKeys<W> | undefined),
    secondArgument?:
      GetWarpedMapOptionKeys<W> | Array<keyof WarpedMapListOptions<W>>,
    thirdArgument?:
      Array<keyof WarpedMapListOptions<W>> | Partial<AnimationOptions>,
    fourthArgument?: Partial<AnimationOptions>
  ): void
  resetMapsAndListOptions(
    firstArgument?:
      string[] | ((mapId: string) => GetWarpedMapOptionKeys<W> | undefined),
    secondArgument?:
      GetWarpedMapOptionKeys<W> | Array<keyof WarpedMapListOptions<W>>,
    thirdArgument?:
      Array<keyof WarpedMapListOptions<W>> | Partial<AnimationOptions>,
    fourthArgument?: Partial<AnimationOptions>
  ): void {
    this.warpedMapList.resetMapsAndListOptions(
      firstArgument,
      secondArgument,
      thirdArgument,
      fourthArgument
    )
  }

  protected loadMissingImagesInViewport(): Promise<void>[] {
    if (!this.viewport) {
      return []
    }
    const viewport = this.viewport

    // Same comment on viewport and warpedMapList being in same projection as below
    const projectedGeoBufferedViewportRectangleBbox = computeBbox(
      viewport.getProjectedGeoBufferedRectangle(
        this.options.overviewRequestViewportBufferRatio
      )
    )

    return this.warpedMapList
      .getWarpedMaps({
        projectedGeoBbox: projectedGeoBufferedViewportRectangleBbox,
        applyMask: false,
        applyAffineTransform: true,
        sorted: false
      })
      .filter(
        (warpedMap) =>
          !warpedMap.hasImage() &&
          !warpedMap.fetchingImageInfo &&
          !warpedMap.imageInfoError
      )
      .map((warpedMap) => warpedMap.loadImage(this.warpedMapList.imagesById))
  }

  protected someImagesInViewport(): boolean {
    if (!this.viewport) {
      return false
    }

    // Note: this must be the largest buffer
    // to make sure prune info is made and maps are pruned
    return Array.from(
      this.findMapsInViewport(
        this.options.anticipateInteraction
          ? this.options.overviewPruneViewportBufferRatio
          : 1
      )
    ).some((mapId) => this.warpedMapList.getWarpedMap(mapId)?.hasImage())
  }

  protected shouldRequestFetchableTiles() {
    return true
  }

  protected assureProjection() {
    if (!this.viewport) {
      return
    }
    const viewport = this.viewport

    if (
      !isEqualProjection(
        this.warpedMapList.options.projection,
        viewport.projection
      )
    ) {
      this.warpedMapList.setListOptions({
        projection: viewport.projection
      })
    }
  }

  protected requestFetchableTiles(): void {
    if (!this.shouldRequestFetchableTiles()) {
      return
    }

    if (!this.viewport) {
      return
    }
    const viewport = this.viewport

    const fetchableTilesForViewport: FetchableTile[] = []
    const overviewFetchableTilesForViewport: FetchableTile[] = []

    const anticipateInteraction = this.options.anticipateInteraction

    const requestViewportBufferRatio = anticipateInteraction
      ? this.options.requestViewportBufferRatio
      : 1
    const overviewRequestViewportBufferRatio = anticipateInteraction
      ? this.options.overviewRequestViewportBufferRatio
      : 1
    const pruneViewportBufferRatio = anticipateInteraction
      ? this.options.pruneViewportBufferRatio
      : 1
    const overviewPruneViewportBufferRatio = anticipateInteraction
      ? this.options.overviewPruneViewportBufferRatio
      : 1

    // The buffer ratios must be in growing (or equal) order, so that each
    // maps-in-viewport set is a superset of the smaller-ratio ones. This lets us
    // derive each smaller set from a larger one by bbox filtering, instead of
    // running a separate RTree query + distance sort per ratio.
    const ratiosInGrowingOrder =
      requestViewportBufferRatio <= overviewRequestViewportBufferRatio &&
      overviewRequestViewportBufferRatio <= pruneViewportBufferRatio &&
      pruneViewportBufferRatio <= overviewPruneViewportBufferRatio
    if (!ratiosInGrowingOrder) {
      throw new Error(
        'Viewport buffer ratios must be in growing (or equal) order: requestViewportBufferRatio <= overviewRequestViewportBufferRatio <= pruneViewportBufferRatio <= overviewPruneViewportBufferRatio'
      )
    }

    // Compute the largest (overview-prune) set once with an RTree query, then
    // derive each smaller set from the next-larger superset by bbox filtering.
    // (request derives from the pure prune set rather than overview-request,
    // which has the anticipated maps unioned in.)
    const mapsInViewportForOverviewPrune = this.findMapsInViewport(
      overviewPruneViewportBufferRatio
    )
    const mapsInViewportForPrune = this.findMapsInViewport(
      pruneViewportBufferRatio,
      mapsInViewportForOverviewPrune
    )
    const mapsInViewportForOverviewRequest = new Set([
      ...this.findMapsInViewport(
        overviewRequestViewportBufferRatio,
        mapsInViewportForPrune
      ),
      ...this.findMapsToAnticipate()
    ])
    const mapsInViewportForRequest = this.findMapsInViewport(
      requestViewportBufferRatio,
      mapsInViewportForOverviewRequest
    )

    // For all maps, reset properties for the current viewport: the (overview) zoomlevels, resource viewport ring and fetchable tiles
    // Order is irrelevant here, so skip the z-index sort.
    for (const warpedMap of this.warpedMapList.getWarpedMaps({
      sorted: false
    })) {
      warpedMap.resetForViewport()
    }

    // Get fetchable tiles for all maps in viewport with request buffer
    // (and set properties for the current viewport for all maps in viewport with prune buffer)
    const projectedGeoBufferedViewportRectangle =
      viewport.getProjectedGeoBufferedRectangle(
        this.options.anticipateInteraction
          ? this.options.requestViewportBufferRatio
          : 1
      )
    for (const mapId of mapsInViewportForPrune) {
      fetchableTilesForViewport.push(
        ...this.getMapFetchableTilesForViewport(
          mapId,
          mapsInViewportForRequest,
          projectedGeoBufferedViewportRectangle
        )
      )
    }

    const fetchableTilesForViewportResolution = fetchableTilesForViewport
      .map((fetchableTile) => getTileResolution(fetchableTile.tile))
      .reduce((a, c) => a + c, 0)
    let overviewFetchableTilesForViewportResolution = 0

    // Get sprite fetchable tiles from tileCache
    const spriteFetchableTiles = this.tileCache
      .getCachedTiles()
      .filter((cachedTile) => cachedTile.isTileFromSprites())
      .filter((cachedTile) =>
        this.warpedMapList
          .getWarpedMap(cachedTile.fetchableTile.mapId)
          ?.shouldRenderMap()
      )
      .map((cachedTile) => cachedTile.fetchableTile)

    // Get overview fetchable tiles for all maps in viewport with overview buffer
    // (and set properties for the current viewport for all maps in viewport with prune buffer)
    if (this.options.anticipateInteraction) {
      for (const mapId of mapsInViewportForOverviewPrune) {
        const mapOverviewFetchableTilesForViewport =
          this.getMapOverviewFetchableTilesForViewport(
            mapId,
            fetchableTilesForViewportResolution +
              overviewFetchableTilesForViewportResolution,
            mapsInViewportForOverviewRequest,
            spriteFetchableTiles
          )
        overviewFetchableTilesForViewportResolution +=
          mapOverviewFetchableTilesForViewport
            .map((fetchableTile) => getTileResolution(fetchableTile.tile))
            .reduce((a, c) => a + c, 0)
        overviewFetchableTilesForViewport.push(
          ...mapOverviewFetchableTilesForViewport
        )
      }
    }

    const allFetchableTilesForViewport = [
      ...fetchableTilesForViewport,
      ...spriteFetchableTiles,
      ...overviewFetchableTilesForViewport
    ]
    const allRequestedTilesForViewport = allFetchableTilesForViewport.filter(
      (fetchableTile) => {
        const warpedMap = this.warpedMapList.getWarpedMap(fetchableTile.mapId)
        return (
          warpedMap?.shouldRenderMap() ||
          warpedMap?.options.anticipateVisibility
        )
      }
    )

    // Request all fetchable tiles to render, and prune tile cache
    this.tileCache.requestFetchableTiles(allRequestedTilesForViewport)
    this.pruneTileCache(mapsInViewportForOverviewPrune)

    // Update map for viewport based on all fetchable tiles
    this.updateMapsForViewport(allFetchableTilesForViewport)
  }

  /**
   * Find the maps whose full mask overlaps the viewport buffered by the given
   * ratio, ordered by distance of their (applied mask) center to the viewport
   * center.
   *
   * When a superset (a set computed at a larger buffer ratio) is passed, this
   * ratio's set is derived from it by keeping only the maps whose full mask
   * bbox still intersects the smaller buffered viewport.
   */
  protected findMapsInViewport(
    viewportBufferRatio?: number,
    superset?: Set<string>
  ): Set<string> {
    if (!this.viewport) {
      return new Set()
    }
    const viewport = this.viewport

    // Using the viewport's projectedGeoBufferedRectangle to look up
    // in the warpedMapList's projectedGeo RTree
    // assumes the viewport and warpedMapList are in the same projection.
    // This is what assureProjection() takes care of, but is worth noting here.
    // (It's also why we don't need to pass a projection in the lookup function)
    const projectedGeoBufferedViewportRectangleBbox = computeBbox(
      viewport.getProjectedGeoBufferedRectangle(viewportBufferRatio)
    )

    if (superset) {
      const mapIds = new Set<string>()
      for (const mapId of superset) {
        const warpedMap = this.warpedMapList.getWarpedMap(mapId)
        if (
          warpedMap &&
          doBboxesIntersect(
            computeBbox(
              warpedMap.getProjectedGeoMask({ applyAffineTransform: true })
            ),
            projectedGeoBufferedViewportRectangleBbox
          )
        ) {
          mapIds.add(mapId)
        }
      }
      return mapIds
    }

    // sorted: false skips the z-index sort in getWarpedMaps, since we sort by
    // distance to the viewport center right after.
    return new Set(
      this.warpedMapList
        .getWarpedMaps({
          projectedGeoBbox: projectedGeoBufferedViewportRectangleBbox,
          sorted: false,
          applyMask: false,
          applyAffineTransform: true
        })
        .map((warpedMap) => {
          return {
            warpedMap,
            projectedGeoSquaredDistanceToViewportCenter: squaredDistance(
              bboxToCenter(warpedMap.projectedGeoAppliedMaskBbox),
              viewport.projectedGeoCenter
            )
          }
        })
        .sort(
          (warpedMapAndDistanceA, warpedMapAndDistanceB) =>
            warpedMapAndDistanceA.projectedGeoSquaredDistanceToViewportCenter -
            warpedMapAndDistanceB.projectedGeoSquaredDistanceToViewportCenter
        )
        .map((warpedMapAndDistance) => warpedMapAndDistance.warpedMap.mapId)
    )
  }

  protected findMapsToAnticipate(): Set<string> {
    // The result is a Set, so order is irrelevant — skip the z-index sort.
    return new Set(
      this.warpedMapList
        .getWarpedMaps({ sorted: false })
        .filter((warpedMap) => warpedMap.options.anticipateVisibility)
        .map((warpedMap) => warpedMap.mapId)
    )
  }

  protected getMapFetchableTilesForViewport(
    mapId: string,
    mapsInViewportForRequest: Set<string>,
    projectedGeoBufferedViewportRectangle: Rectangle
  ): FetchableTile[] {
    if (!this.viewport) {
      return []
    }
    const viewport = this.viewport

    const warpedMap = this.warpedMapList.getWarpedMap(mapId)

    if (!warpedMap) {
      return []
    }

    if (!warpedMap.shouldRenderMap()) {
      return []
    }

    if (!warpedMap.hasImage()) {
      // Note: don't load image information here
      // this would imply waiting for the first throttling cycle to complete
      // before acting on a sucessful load
      return []
    }

    // Find TileZoomLevel for the current viewport
    // Note the equivalence of the following two:
    // - warpedMap.getApproxResourceToViewportScale(viewport)
    // - warpedMap.resourceToProjectedGeoScale * viewport.projectedGeoPerViewportScale
    const tileZoomLevel = getTileZoomLevelForScale(
      warpedMap.image.tileZoomLevels,
      warpedMap.getResourceToViewportScale(viewport) /
        getAffineTransformScale(warpedMap.projectedGeoAffineTransform),
      this.options.scaleFactorCorrection,
      this.options.log2ScaleFactorCorrection
    )
    warpedMap.setTileZoomLevelForViewport(tileZoomLevel)

    // Adapt projectedGeoBufferedViewportRectangle using warpedMap's affine transform
    projectedGeoBufferedViewportRectangle = affineTransformPoints(
      invertAffineTransform(warpedMap.projectedGeoAffineTransform),
      projectedGeoBufferedViewportRectangle
    )
    // Compute viewport in resource
    // Note: since the backward transformation is not the exact inverse of the forward
    // there is an inherent imperfection in this computation
    // which could lead to inaccurate tile loading.
    // In general, this is made up for by the buffers.
    // Note: this is the first time the backwards transformation is computed
    // which can cause unexpected errors (this isn't computed and hence check when adding maps)
    // so we catch such error and pass them to the user as events.
    // Transforming the viewport back to resource
    const transformerOptions = {
      maxDepth: 2,
      minOffsetRatio: 0.00001
    }
    // This can be expensive at high maxDepth and seems to work fine with maxDepth = 0
    // If an internal projection is present, some refinement is needed.
    let resourceBufferedViewportRing
    try {
      resourceBufferedViewportRing =
        warpedMap.projectedTransformer.transformToResource(
          [projectedGeoBufferedViewportRectangle],
          transformerOptions
        )[0]
    } catch (error) {
      if (error instanceof Error) {
        const errorEvent = new WarpedMapErrorEvent(
          new Error('Error while transforming to resource', {
            cause: error
          }),
          { mapIds: [mapId] }
        )
        this.dispatchEvent(errorEvent)
      }
      // Return no tiles, which will exclude this map from mapsInViewport etc.
      // and hence all further rendering.
      return []
    }
    warpedMap.setProjectedGeoBufferedViewportRectangleForViewport(
      projectedGeoBufferedViewportRectangle
    )
    warpedMap.setResourceBufferedViewportRingForViewport(
      resourceBufferedViewportRing
    )
    // Assure variables exist on warpedMap, that should be computed by the setters above
    if (!warpedMap.resourceBufferedViewportRingBboxForViewport) {
      throw new Error('No resourceBufferedViewportRingBboxForViewport')
    }

    // Compute intersection of bboxes of to-resource-back-transformed viewport and resource applied mask
    const resourceBufferedViewportRingBboxAndResourceAppliedMaskBboxIntersection =
      intersectBboxes(
        warpedMap.resourceBufferedViewportRingBboxForViewport,
        warpedMap.resourceAppliedMaskBbox
      )
    warpedMap.setResourceBufferedViewportRingBboxAndResourceAppliedMaskBboxIntersectionForViewport(
      resourceBufferedViewportRingBboxAndResourceAppliedMaskBboxIntersection
    )

    // If this map it outside of the viewport with request buffer, stop here:
    // in this case we only ran this function to set the properties for the current viewport
    // so we can use them reliable while pruning
    if (!mapsInViewportForRequest.has(mapId)) {
      return []
    }

    // If the intersection of the bboxes is undefined, we don't need to compute any tiles.
    // This should in general only happen if the previous check also returned false.
    if (
      !resourceBufferedViewportRingBboxAndResourceAppliedMaskBboxIntersection
    ) {
      return []
    }

    // Find tiles covering this intersection of bboxes of to-resource-back-transformed viewport and mask
    // by computing the tiles covering this bbox's rectangle at the tilezoomlevel
    let tiles = computeTilesCoveringRingAtTileZoomLevel(
      bboxToRectangle(
        resourceBufferedViewportRingBboxAndResourceAppliedMaskBboxIntersection
      ),
      tileZoomLevel,
      [warpedMap.image.width, warpedMap.image.height]
    )

    // Don't include tiles that have zoomlevels close to sprite tiles of this map
    tiles = this.filterOutTilesCloseToSpriteTiles(tiles, warpedMap)

    // Sort tiles to load in order of their distance to viewport center
    const resourceBufferedViewportRingCenter = bboxToCenter(
      warpedMap.resourceBufferedViewportRingBboxForViewport
    )
    tiles.sort(
      (tileA, tileB) =>
        squaredDistanceTileToPoint(tileA, resourceBufferedViewportRingCenter) -
        squaredDistanceTileToPoint(tileB, resourceBufferedViewportRingCenter)
    )

    // Make fetchable tiles
    const fetchableTiles = tiles.map((tile) =>
      FetchableTile.fromWarpedMap(tile, warpedMap)
    )
    warpedMap.setFetchableTilesForViewport(fetchableTiles)

    return fetchableTiles
  }

  protected getMapOverviewFetchableTilesForViewport(
    mapId: string,
    totalFetchableTilesForViewportResolution: number,
    mapsInViewportForOverviewRequest: Set<string>,
    spriteFetchabelTiles: FetchableTile[]
  ): FetchableTile[] {
    if (!this.viewport) {
      return []
    }
    const viewport = this.viewport

    const warpedMap = this.warpedMapList.getWarpedMap(mapId)

    if (!warpedMap) {
      return []
    }

    if (
      !warpedMap.shouldRenderMap() &&
      !warpedMap.options.anticipateVisibility
    ) {
      return []
    }

    if (!warpedMap.hasImage()) {
      // Note: don't load image information here
      // this would imply waiting for the first throttling cycle to complete
      // before acting on a successful load
      return []
    }

    // No overview tiles if too many fetchable tiles (normal and overview) in total already
    // or if many maps to render
    // or if tiles from sprites
    const maxTotalFetchableTilesResolution =
      viewport.viewportResolution * this.options.maxTotalOverviewResolutionRatio
    if (
      totalFetchableTilesForViewportResolution >
        maxTotalFetchableTilesResolution ||
      spriteFetchabelTiles.length > 0
    ) {
      return []
    }

    // Find the fitting overview zoomlevel, if any
    const overviewTilesMaxResolution =
      warpedMap.options.overviewTilesMaxResolution == undefined
        ? Math.min(
            viewport.viewportResolution,
            (viewport.viewportResolution *
              this.options.maxTotalOverviewResolutionRatio) /
              this.visibleMapsInList.size
          )
        : warpedMap.options.overviewTilesMaxResolution
    const overviewTileZoomLevel = warpedMap.image.tileZoomLevels
      .filter(
        (tileZoomLevel, index) =>
          getTileZoomLevelResolution(tileZoomLevel) <=
            overviewTilesMaxResolution ||
          (warpedMap.options.overviewTilesMaxResolution == undefined
            ? index == 0
            : false)
        // Only consider zoomlevels that don't contain too many pixels
        // and if overviewTilesMaxResolution is undefined also consider the highest one.
      )
      .sort(
        (tileZoomLevel0, tileZoomLevel1) =>
          tileZoomLevel1.scaleFactor - tileZoomLevel0.scaleFactor
        // Enforcing default decending order, e.g. from 16 to 1
      )
      .at(
        warpedMap.options.overviewTilesSelection == 'highest' ? 0 : -1
        // Select the highest or lowest remaining zoomlevel
      )
    warpedMap.setOverviewTileZoomLevelForViewport(overviewTileZoomLevel)

    // If this map is outside of the viewport with overview buffer, or if the map is invisible, stop here:
    // in thise case we only ran this function to set the properties for the current viewport
    // so we can use them relyably while pruning
    if (
      !warpedMap.options.anticipateVisibility &&
      (!mapsInViewportForOverviewRequest.has(mapId) ||
        !warpedMap.shouldRenderMap())
    ) {
      return []
    }

    // If the overview tile zoomlevel scalefactor is the same or lower than tile zoom level scalefactor for the current viewport
    // then this is not really an 'overview' tilezoomlevel, so don't proceed
    if (
      !overviewTileZoomLevel ||
      (warpedMap.tileZoomLevelForViewport &&
        overviewTileZoomLevel.scaleFactor <=
          warpedMap.tileZoomLevelForViewport.scaleFactor)
    ) {
      return []
    }

    // Find all tiles at overview scalefactor
    let overviewTiles = getTilesAtScaleFactor(
      overviewTileZoomLevel.scaleFactor,
      warpedMap.image
    )

    // Don't include tiles that have zoomlevels close to sprite tiles of this map
    overviewTiles = this.filterOutTilesCloseToSpriteTiles(
      overviewTiles,
      warpedMap
    )

    // Make fetchable tiles
    const overviewFetchableTiles = overviewTiles.map((tile) =>
      FetchableTile.fromWarpedMap(tile, warpedMap)
    )
    warpedMap.setOverviewFetchableTilesForViewport(overviewFetchableTiles)

    return overviewFetchableTiles
  }

  protected updateMapsForViewport(
    allFetchableTilesForViewport: FetchableTile[]
  ): {
    mapsInListEntering: string[]
    mapsInListLeaving: string[]
    mapsWithFetchableTilesForViewportEntering: string[]
    mapsWithFetchableTilesForViewportLeaving: string[]
    mapsInViewportEntering: string[]
    mapsInViewportLeaving: string[]
  } {
    this.previousVisibleMapsInList = this.visibleMapsInList
    this.visibleMapsInList = new Set(
      this.warpedMapList.getMapIds({ onlyVisible: true })
    )

    const { mapsEntering: mapsInListEntering, mapsLeaving: mapsInListLeaving } =
      this.mapsAndPreviousToEnteringAndLeaving(
        Array.from(this.previousVisibleMapsInList),
        Array.from(this.visibleMapsInList)
      )

    this.mapsWithFetchableTilesForPreviousViewport =
      this.mapsWithFetchableTilesForViewport
    this.mapsWithFetchableTilesForViewport = new Set(
      Array.from(
        new Set(allFetchableTilesForViewport.map((t) => t.mapId))
      ).sort((mapId0, mapId1) =>
        this.warpedMapList.orderMapIdsByZIndex(mapId0, mapId1)
      )
    )

    this.mapsInPreviousViewport = this.mapsInViewport
    this.mapsInViewport = this.findMapsInViewport()

    const {
      mapsEntering: mapsWithFetchableTilesForViewportEntering,
      mapsLeaving: mapsWithFetchableTilesForViewportLeaving
    } = this.mapsAndPreviousToEnteringAndLeaving(
      Array.from(this.mapsWithFetchableTilesForPreviousViewport),
      Array.from(this.mapsWithFetchableTilesForViewport)
    )

    const {
      mapsEntering: mapsInViewportEntering,
      mapsLeaving: mapsInViewportLeaving
    } = this.mapsAndPreviousToEnteringAndLeaving(
      Array.from(this.mapsInPreviousViewport),
      Array.from(this.mapsInViewport)
    )

    for (const mapId of mapsWithFetchableTilesForViewportLeaving) {
      this.clearMap(mapId)
    }

    for (const mapId of mapsInViewportEntering) {
      this.dispatchEvent(
        new WarpedMapEvent(WarpedMapEventType.WARPEDMAPENTERED, {
          mapIds: [mapId]
        })
      )
    }
    for (const mapId of mapsInViewportLeaving) {
      this.dispatchEvent(
        new WarpedMapEvent(WarpedMapEventType.WARPEDMAPLEFT, {
          mapIds: [mapId]
        })
      )
    }

    return {
      mapsInListEntering,
      mapsInListLeaving,
      mapsWithFetchableTilesForViewportEntering,
      mapsWithFetchableTilesForViewportLeaving,
      mapsInViewportEntering,
      mapsInViewportLeaving
    }
  }

  protected mapsAndPreviousToEnteringAndLeaving(
    previousMaps: string[],
    maps: string[]
  ): {
    mapsEntering: string[]
    mapsLeaving: string[]
  } {
    // TODO: handle everything as Set() once JS supports filter on sets.
    // And speed up with anonymous functions with the Set.prototype.difference() once broadly supported
    const mapsEntering = maps.filter((mapId) => !previousMaps.includes(mapId))
    const mapsLeaving = previousMaps.filter((mapId) => !maps.includes(mapId))

    return {
      mapsEntering: mapsEntering,
      mapsLeaving: mapsLeaving
    }
  }

  protected pruneTileCache(mapsInViewportForOverviewPrune: Set<string>) {
    // Create pruneInfo for all maps in viewport with prune overview buffer
    const pruneInfoByMapId: Map<string, MapPruneInfo> = new Map()
    for (const warpedMap of this.warpedMapList.getWarpedMaps({
      mapIds: mapsInViewportForOverviewPrune,
      sorted: false
    })) {
      pruneInfoByMapId.set(warpedMap.mapId, {
        tileZoomLevelForViewport: warpedMap.tileZoomLevelForViewport,
        overviewTileZoomLevelForViewport:
          warpedMap.overviewTileZoomLevelForViewport,
        resourceViewportRingBboxForViewport:
          warpedMap.resourceBufferedViewportRingBboxForViewport
      })
    }
    this.tileCache.prune(pruneInfoByMapId)
  }

  protected filterOutTilesCloseToSpriteTiles(
    tiles: Tile[],
    warpedMap: WarpedMap
  ) {
    // TODO: review efficiency

    const spriteCachedTiles = this.tileCache
      .getMapCachedTiles(warpedMap.mapId)
      .filter((cachedTile) => cachedTile.isTileFromSprites())
    const spriteCachedTilesScaleFactors = spriteCachedTiles.map(
      (cachedTile) => cachedTile.fetchableTile.tile.tileZoomLevel.scaleFactor
    )
    return tiles.filter((tile) => {
      for (const spriteCachedTilesScaleFactor of spriteCachedTilesScaleFactors) {
        const log2ScaleFactorDiff =
          Math.log2(tile.tileZoomLevel.scaleFactor) -
          Math.log2(spriteCachedTilesScaleFactor)
        const scaleFactorDiffWithinHigherTolerance =
          log2ScaleFactorDiff <=
          this.options.spritesMaxHigherLog2ScaleFactorDiff
        const scaleFactorDiffWithinLowerTolerance =
          -log2ScaleFactorDiff <=
          this.options.spritesMaxLowerLog2ScaleFactorDiff
        if (
          scaleFactorDiffWithinHigherTolerance &&
          scaleFactorDiffWithinLowerTolerance
        ) {
          return false
        }
      }
      return true
    })
  }

  clear() {
    for (const mapId of this.mapsInViewport) {
      this.dispatchEvent(
        new WarpedMapEvent(WarpedMapEventType.WARPEDMAPLEFT, {
          mapIds: [mapId]
        })
      )
    }

    this.previousVisibleMapsInList = new Set()
    this.visibleMapsInList = new Set()
    this.mapsInPreviousViewport = new Set()
    this.mapsInViewport = new Set()
    this.mapsWithFetchableTilesForPreviousViewport = new Set()
    this.mapsWithFetchableTilesForViewport = new Set()
    this.mapsWithRequestedTilesForViewport = new Set()

    this.warpedMapList.clear()
    this.tileCache.clear()
    this.spritesTileCache.clear()
  }

  /**
   * Destroys this renderer, its warped map list (also one passed in via
   * options: ownership transfers) and its tile caches.
   */
  destroy() {
    if (this.destroyed) {
      return
    }
    this.destroyed = true

    this.removeEventListeners() // first, so nothing reacts to the teardown
    this.warpedMapList.destroy()
    this.spritesTileCache.destroy() // before tileCache: it feeds it
    this.tileCache.destroy()
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected clearMap(mapId: string): void {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected mapTileLoaded(event: Event): void {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected mapTileDeleted(event: Event): void {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected imageLoaded(event: Event): void {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected imageInfoFetchError(event: Event): void {}

  protected error(event: Event): void {
    if (event instanceof WarpedMapErrorEvent) {
      this.dispatchEvent(
        new WarpedMapErrorEvent(
          event.error,
          event.data,
          WarpedMapEventType.ERROR
        )
      )
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected warpedMapAdded(event: Event): void {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected warpedMapRemoved(event: Event): void {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected prepareChange(event: Event): void {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected immediateChange(event: Event): void {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  protected animatedChange(event: Event): void {}

  protected changed() {
    this.dispatchEvent(new WarpedMapEvent(WarpedMapEventType.CHANGED))
  }

  protected addEventListeners() {
    this.tileCache.addEventListener(
      WarpedMapEventType.MAPTILELOADED,
      this.#boundMapTileLoaded
    )
    this.tileCache.addEventListener(
      WarpedMapEventType.MAPTILEDELETED,
      this.#boundMapTileDeleted
    )
    this.warpedMapList.addEventListener(
      WarpedMapEventType.IMAGELOADED,
      this.#boundImageLoaded
    )
    this.warpedMapList.addEventListener(
      WarpedMapEventType.ERROR,
      this.#boundError
    )
    this.warpedMapList.addEventListener(
      WarpedMapEventType.IMAGEINFOFETCHERROR,
      this.#boundImageInfoFetchError
    )
    this.warpedMapList.addEventListener(
      WarpedMapEventType.WARPEDMAPADDED,
      this.#boundWarpedMapAdded
    )
    this.warpedMapList.addEventListener(
      WarpedMapEventType.WARPEDMAPREMOVED,
      this.#boundWarpedMapRemoved
    )
    this.warpedMapList.addEventListener(
      WarpedMapEventType.PREPARECHANGE,
      this.#boundPrepareChange
    )
    this.warpedMapList.addEventListener(
      WarpedMapEventType.ANIMATEDCHANGE,
      this.#boundAnimatedChange
    )
    this.warpedMapList.addEventListener(
      WarpedMapEventType.IMMEDIATECHANGE,
      this.#boundImmediateChange
    )
  }

  protected removeEventListeners() {
    this.tileCache.removeEventListener(
      WarpedMapEventType.MAPTILELOADED,
      this.#boundMapTileLoaded
    )
    this.tileCache.removeEventListener(
      WarpedMapEventType.MAPTILEDELETED,
      this.#boundMapTileDeleted
    )
    this.warpedMapList.removeEventListener(
      WarpedMapEventType.IMAGELOADED,
      this.#boundImageLoaded
    )
    this.warpedMapList.removeEventListener(
      WarpedMapEventType.IMAGEINFOFETCHERROR,
      this.#boundImageInfoFetchError
    )
    this.warpedMapList.removeEventListener(
      WarpedMapEventType.ERROR,
      this.#boundError
    )
    this.warpedMapList.removeEventListener(
      WarpedMapEventType.WARPEDMAPADDED,
      this.#boundWarpedMapAdded
    )
    this.warpedMapList.removeEventListener(
      WarpedMapEventType.WARPEDMAPREMOVED,
      this.#boundWarpedMapRemoved
    )
    this.warpedMapList.removeEventListener(
      WarpedMapEventType.PREPARECHANGE,
      this.#boundPrepareChange
    )
    this.warpedMapList.removeEventListener(
      WarpedMapEventType.ANIMATEDCHANGE,
      this.#boundAnimatedChange
    )
    this.warpedMapList.removeEventListener(
      WarpedMapEventType.IMMEDIATECHANGE,
      this.#boundImmediateChange
    )
  }
}
