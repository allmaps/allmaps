import inside from 'point-in-polygon-hao'

import { generateChecksum } from '@allmaps/id/sync'
import {
  parseAnnotation,
  validateGeoreferencedMap,
  type GeoreferencedMap
} from '@allmaps/annotation'
import {
  lonLatProjection,
  webMercatorProjection,
  projectPoint,
  projectPoints,
  projectBbox
} from '@allmaps/project'
import { Image } from '@allmaps/iiif-parser'

import { RTree } from './RTree.js'
import { createWarpedMapFactory, WarpedMap } from './WarpedMap.js'
import { WebGL2WarpedMap } from './WebGL2WarpedMap.js'

import {
  affineTransformPoints,
  bboxToCenter,
  closePolygon,
  computeBbox,
  convexHull,
  doBboxesIntersect,
  mergeOptions,
  mergePartialOptions,
  optionKeysToUndefinedOptions,
  pointInBbox
} from '@allmaps/stdlib'
import {
  WarpedMapErrorEvent,
  WarpedMapEvent,
  WarpedMapEventType
} from '../shared/events.js'

import type { Ring, Bbox, Point } from '@allmaps/types'

import type {
  BatchMapResult,
  BatchOptions,
  GetWarpedMapOptions,
  ProjectionOptions,
  SelectionOptions,
  AnimationOptions,
  WarpedMapListOptions,
  AnimationInternalOptions,
  AnimationStage,
  GetWarpedMapOptionKeys,
  WebGL2WarpedMapOptions
} from '../shared/types.js'

const DEFAULT_SELECTION_OPTIONS: SelectionOptions = {
  sorted: true,
  applyMask: true,
  applyAffineTransform: false
}
export const DEFAULT_ANIMATION_OPTIONS: AnimationOptions = {
  animate: true,
  duration: 300
}
export const DEFAULT_ANIMATION_INTERNAL_OPTIONS: AnimationInternalOptions = {
  stage: 'pre'
}

function ensureError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

/**
 * An ordered list of WarpedMaps. This class contains an optional RTree
 * for quickly looking up maps using their Bbox
 * @template W - The type of WarpedMap objects in this list
 */
export class WarpedMapList<W extends WarpedMap> extends EventTarget {
  DEFAULT_WARPED_MAP_LIST_OPTIONS: WarpedMapListOptions<W>

  warpedMapsById: Map<string, W>
  zIndices: Map<string, number>

  imagesById: Map<string, Image>

  geoMaskRTree?: RTree
  geoFullMaskRTree?: RTree
  geoAffineTransformedMaskRTree?: RTree
  geoAffineTransformedFullMaskRTree?: RTree
  projectedGeoMaskRTree?: RTree
  projectedGeoFullMaskRTree?: RTree
  projectedGeoAffineTransformedMaskRTree?: RTree
  projectedGeoAffineTransformedFullMaskRTree?: RTree

  options: WarpedMapListOptions<W>

  #boundImageLoadedByMapId: Map<string, EventListener>
  #boundImageInfoFetchErrorByMapId: Map<string, EventListener>

  /**
   * Creates an instance of a WarpedMapList
   *
   * @param options - Options of this list, which will be set on newly added maps as their list options
   */
  constructor(options?: Partial<WarpedMapListOptions<W>>) {
    super()

    this.DEFAULT_WARPED_MAP_LIST_OPTIONS = {
      createRTree: true,
      rtreeUpdatedOptions: [
        'gcps',
        'resourceMask',
        'transformationType',
        'internalProjection',
        'projection',
        'projectedGeoAffineTransform'
      ],
      animatedOptions: [
        'visible',
        'applyMask',
        'transformationType',
        'internalProjection',
        'distortionMeasure',
        'projectedGeoAffineTransform'
      ],
      projection: webMercatorProjection,
      warpedMapFactory: createWarpedMapFactory<W>(),
      batchFailureMode: 'best-effort'
    }

    this.warpedMapsById = new Map()
    this.zIndices = new Map()
    this.imagesById = new Map()
    this.#boundImageLoadedByMapId = new Map()
    this.#boundImageInfoFetchErrorByMapId = new Map()

    this.options = mergeOptions(
      this.DEFAULT_WARPED_MAP_LIST_OPTIONS,
      options
    ) as WarpedMapListOptions<W>

    if (this.options.createRTree) {
      this.geoMaskRTree = new RTree()
      this.geoFullMaskRTree = new RTree()
      this.geoAffineTransformedMaskRTree = new RTree()
      this.geoAffineTransformedFullMaskRTree = new RTree()
      this.projectedGeoMaskRTree = new RTree()
      this.projectedGeoFullMaskRTree = new RTree()
      this.projectedGeoAffineTransformedMaskRTree = new RTree()
      this.projectedGeoAffineTransformedFullMaskRTree = new RTree()
    }
  }

  /**
   * Adds a georeferenced map to this list
   *
   * @param georeferencedMap - Georeferenced Map
   * @param mapOptions - Map options
   * @returns Map ID of the map that was added
   */
  addGeoreferencedMap(
    georeferencedMap: unknown,
    mapOptions?: Partial<GetWarpedMapOptions<W>>
  ): string {
    const validatedGeoreferencedMapOrMaps =
      validateGeoreferencedMap(georeferencedMap)

    if (Array.isArray(validatedGeoreferencedMapOrMaps)) {
      throw new Error(
        'Expected a single georeferenced map, but got an array of georeferenced maps. Please use addGeoreferencedMaps to add multiple maps at once.'
      )
    }

    const validatedGeoreferencedMap = validatedGeoreferencedMapOrMaps

    const results = this.#addGeoreferencedMapInternal(
      validatedGeoreferencedMap,
      mapOptions
    )

    return results
  }

  /**
   * Adds georeferenced maps
   *
   * @param georeferencedMaps - Georeferenced Maps
   * @param mapOptions - Map options
   * @param batchOptions - Batch options
   * @returns Batch results of the maps that were added
   */
  addGeoreferencedMaps(
    georeferencedMaps: unknown,
    mapOptions?: Partial<GetWarpedMapOptions<W>>,
    batchOptions?: Partial<BatchOptions>
  ): BatchMapResult[] {
    const validatedGeoreferencedMapOrMaps =
      validateGeoreferencedMap(georeferencedMaps)

    const validatedGeoreferencedMaps = Array.isArray(
      validatedGeoreferencedMapOrMaps
    )
      ? validatedGeoreferencedMapOrMaps
      : [validatedGeoreferencedMapOrMaps]

    const results = this.#addGeoreferencedMapsInternal(
      validatedGeoreferencedMaps,
      mapOptions,
      batchOptions
    )

    return results
  }

  /**
   * Removes a georeferenced map from this list
   *
   * @param georeferencedMap - Georeferenced Map
   * @returns Map ID of the removed map, or an error
   */
  removeGeoreferencedMap(georeferencedMap: unknown): string {
    const validatedGeoreferencedMapOrMaps =
      validateGeoreferencedMap(georeferencedMap)

    if (Array.isArray(validatedGeoreferencedMapOrMaps)) {
      throw new Error(
        'Expected a single georeferenced map, but got an array of georeferenced maps. Please use removeGeoreferencedMaps to add multiple maps at once.'
      )
    }

    const validatedGeoreferencedMap = validatedGeoreferencedMapOrMaps
    const results = this.#removeGeoreferencedMapInternal(
      validatedGeoreferencedMap
    )
    return results
  }

  /**
   * Removes georeferenced maps from this list
   *
   * @param georeferencedMaps - Georeferenced Maps
   * @param batchOptions - Batch options
   * @returns Map ID of the removed map, or an error
   */
  removeGeoreferencedMaps(
    georeferencedMaps: unknown,
    batchOptions?: Partial<BatchOptions>
  ): BatchMapResult[] {
    const validatedGeoreferencedMapOrMaps =
      validateGeoreferencedMap(georeferencedMaps)

    const validatedGeoreferencedMaps = Array.isArray(
      validatedGeoreferencedMapOrMaps
    )
      ? validatedGeoreferencedMapOrMaps
      : [validatedGeoreferencedMapOrMaps]

    const results = this.#removeGeoreferencedMapsInternal(
      validatedGeoreferencedMaps,
      batchOptions
    )
    return results
  }

  /**
   * Removes a georeferenced map from the list by its ID
   *
   * @param mapId - Map ID
   * @returns Map ID of the removed map
   */
  removeGeoreferencedMapById(mapId: string): string {
    const result = this.#removeGeoreferencedMapByIdInternal(mapId)
    return result
  }

  /**
   * Parses an annotation and adds its georeferenced map to this list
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
  ): BatchMapResult[] {
    const maps = parseAnnotation(annotation)
    const results = this.#addGeoreferencedMapsInternal(
      maps,
      mapOptions,
      batchOptions
    )
    return results
  }

  /**
   * Parses an annotation and removes its georeferenced map from this list
   *
   * @param annotation - Georeference Annotation
   * @param batchOptions - Batch options
   * @returns Batch results of the maps that were removed
   */
  removeGeoreferenceAnnotation(
    annotation: unknown,
    batchOptions?: Partial<BatchOptions>
  ): BatchMapResult[] {
    const maps = parseAnnotation(annotation)
    const results = this.#removeGeoreferencedMapsInternal(maps, batchOptions)
    return results
  }

  /**
   * Update the maps in the list using the warpedMapFactory
   *
   * This function is used when creating a WarpedMapList from scratch
   * and later including it in a specific renderer (e.g. a WebGL2Renderer)
   * which has a specific warpedMapFactory (e.g. including the WebGL context)
   * which could not be applied in the initial WarpedMapList.
   * This function recreates the WarpedMaps using the factory.
   *
   * It is import to do this after the event listeners on the warpedmaplist
   * are added to the renderer, so the WARPEDMAPADDED event is passed.
   *
   * @param batchOptions - Batch options
   */
  updateWarpedMapsUsingFactory(
    batchOptions?: Partial<BatchOptions>
  ): BatchMapResult[] {
    const results: BatchMapResult[] = []

    for (const [index, warpedMap] of Array.from(
      this.warpedMapsById.values()
    ).entries()) {
      try {
        const updatedWarpedMap = this.options.warpedMapFactory(
          warpedMap.mapId,
          warpedMap.georeferencedMap,
          this.options,
          warpedMap.mapOptions as Partial<GetWarpedMapOptions<W>>
        )

        this.warpedMapsById.set(warpedMap.mapId, updatedWarpedMap)
        this.#removeEventListenersFromWarpedMap(warpedMap)
        warpedMap.destroy()

        // Note: zIndices don't have to be updated since they only use mapId
        // Note: RTree doesn't have to be updated since they only use mapId and geoMask

        this.#addEventListenersToWarpedMap(updatedWarpedMap)

        this.dispatchEvent(
          new WarpedMapEvent(WarpedMapEventType.WARPEDMAPADDED, {
            mapIds: [warpedMap.mapId]
          })
        )

        results.push({ ok: true, mapId: warpedMap.mapId, index })
      } catch (error) {
        const batchError = ensureError(error)

        if (this.#getBatchFailureMode(batchOptions) === 'fail-fast') {
          throw batchError
        }

        this.#removeGeoreferencedMapByIdInternal(warpedMap.mapId)
        this.#dispatchBatchError(batchError, warpedMap.mapId)
        results.push({
          ok: false,
          error: batchError,
          index,
          mapId: warpedMap.mapId
        })
      }
    }

    return results
  }

  /**
   * Adds image informations, parses them to images and adds them to the image cache
   *
   * @param imageInfos - Image informations
   * @returns Image IDs of the image informations that were added
   */
  addImageInfos(imageInfos: unknown[]): string[] {
    const result = []
    const images = imageInfos.map((imageInfo) => Image.parse(imageInfo))
    for (const image of images) {
      this.imagesById.set(image.uri, image)
      result.push(image.uri)
    }

    this.dispatchEvent(new WarpedMapEvent(WarpedMapEventType.IMAGEINFOSADDED))

    return result
  }

  /**
   * Get mapIds for selected maps
   *
   * The options allow to select maps in one of the following ways:
   * - select specific mapIds
   * - select maps that overlap with a given point. Use geoPoint or projectedGeoPoint. Optionally specify projection for projectedGeoPoint. Use applyMask and applyAffineTransform to specify which mask should be used when computing overlap.
   * - select maps whose bbox overlap with the specified bbox. Use geoBbox or projectedGeoBbox. Optionally specify projection for projectedGeoBbox. Use applyMask and applyAffineTransform to specify which mask should be used when computing overlap.
   *
   * The options also allow to improve the resulting selection:
   * - filter for visible maps
   * - sort the result by z-index
   *
   * @param partialOptions - Selection and projection options, defaults to all maps, applied mask and current projection
   * @returns mapIds
   */
  getMapIds(
    partialOptions?: Partial<SelectionOptions & ProjectionOptions>
  ): string[] {
    // Enable the same selection options when getting mapIds
    return this.getWarpedMaps(partialOptions).map(
      (warpedMap) => warpedMap.mapId
    )
  }

  /**
   * Get the WarpedMap instances for selected maps
   *
   * The options allow to select maps in one of the following ways:
   * - select specific mapIds
   * - select maps that overlap with a given point. Use geoPoint or projectedGeoPoint. Optionally specify projection for projectedGeoPoint. Use applyMask and applyAffineTransform to specify which mask should be used when computing overlap.
   * - select maps whose bbox overlap with the specified bbox. Use geoBbox or projectedGeoBbox. Optionally specify projection for projectedGeoBbox. Use applyMask and applyAffineTransform to specify which mask should be used when computing overlap.
   *
   * The options also allow to improve the resulting selection:
   * - filter for visible maps
   * - sort the result by z-index
   *
   * @param partialOptions - Selection and projection options, defaults to all maps, applied mask and current projection
   * @returns WarpedMap instances
   */
  getWarpedMaps(
    partialOptions?: Partial<SelectionOptions & ProjectionOptions>
  ): Array<W> {
    const options = mergeOptions(
      mergeOptions(DEFAULT_SELECTION_OPTIONS, {
        projection: this.options.projection
      }),
      partialOptions
    )

    let mapIds
    if (options.mapIds === undefined) {
      const geoRTree = options.applyMask
        ? options.applyAffineTransform
          ? this.geoAffineTransformedMaskRTree
          : this.geoMaskRTree
        : options.applyAffineTransform
          ? this.geoAffineTransformedFullMaskRTree
          : this.geoFullMaskRTree
      const projectedGeoRTree = options.applyMask
        ? options.applyAffineTransform
          ? this.projectedGeoAffineTransformedMaskRTree
          : this.projectedGeoMaskRTree
        : options.applyAffineTransform
          ? this.projectedGeoAffineTransformedFullMaskRTree
          : this.projectedGeoFullMaskRTree

      if (options.geoPoint) {
        // Select by geoPoint
        mapIds =
          geoRTree?.searchFromPoint(options.geoPoint) ??
          this.#getMapIdsFromPoint(
            options.geoPoint,
            (warpedMap) => computeBbox(warpedMap.getGeoMask(options)),
            (warpedMap) => warpedMap.getGeoMask(options)
          )
      } else if (options.geoBbox) {
        // Select by geoBbox
        mapIds =
          geoRTree?.searchFromBbox(options.geoBbox) ??
          this.#getMapIdsFromBbox(options.geoBbox, (warpedMap) =>
            computeBbox(warpedMap.getGeoMask(options))
          )
      } else if (options.projectedGeoPoint) {
        // Select by projectedGeoPoint
        const projectedGeoPoint = projectPoint(
          options.projection,
          this.options.projection,
          options.projectedGeoPoint
        )
        mapIds =
          projectedGeoRTree?.searchFromPoint(projectedGeoPoint) ??
          this.#getMapIdsFromPoint(
            projectedGeoPoint,
            (warpedMap) => computeBbox(warpedMap.getProjectedGeoMask(options)),
            (warpedMap) => warpedMap.getProjectedGeoMask(options)
          )
      } else if (options.projectedGeoBbox) {
        // Select by projectedGeoBbox
        const projectedGeoBbox = projectBbox(
          options.projection,
          this.options.projection,
          options.projectedGeoBbox
        )
        mapIds =
          projectedGeoRTree?.searchFromBbox(projectedGeoBbox) ??
          this.#getMapIdsFromBbox(projectedGeoBbox, (warpedMap) =>
            computeBbox(warpedMap.getProjectedGeoMask(options))
          )
      } else {
        // Select all
        mapIds = Array.from(this.warpedMapsById.keys())
      }
    } else {
      // Select specified
      mapIds = options.mapIds
    }

    const warpedMaps: W[] = []

    // If failed to find maps, return empty
    if (mapIds === undefined) {
      return warpedMaps
    }

    // Limit to visible
    for (const mapId of mapIds) {
      const warpedMap = this.warpedMapsById.get(mapId)
      if (
        warpedMap &&
        (options.onlyVisible ? warpedMap.options.visible : true)
      ) {
        warpedMaps.push(warpedMap)
      }
    }

    // Sort by Z-index, unless the caller opted out with sorted: false
    if (options.sorted !== false) {
      warpedMaps.sort((map0, map1) =>
        this.orderMapIdsByZIndex(map0.mapId, map1.mapId)
      )
    }

    return warpedMaps
  }

  /**
   * Get the WarpedMap instance for a map
   *
   * @param mapId - Map ID of the requested WarpedMap instance
   * @returns WarpedMap instance, or undefined
   */
  getWarpedMap(mapId: string): W | undefined {
    return this.warpedMapsById.get(mapId)
  }

  /**
   * Get the center of the bounding box of the maps in this list
   *
   * The result is returned in lon-lat `EPSG:4326` by default.
   *
   * @param options - Selection and projection options, defaults to all maps, applied mask and current projection
   * @returns The center of the bbox of all selected maps, in the chosen projection, or undefined if there were no maps matching the selection.
   */
  getMapsCenter(
    options?: Partial<SelectionOptions & ProjectionOptions>
  ): Point | undefined {
    const bbox = this.getMapsBbox(options)
    if (bbox) {
      return bboxToCenter(bbox)
    }
  }

  /**
   * Get the bounding box of the maps in this list
   *
   * The result is returned in lon-lat `EPSG:4326` by default.
   *
   * @param options - Selection and projection options, defaults to all maps, applied mask and current projection
   * @returns The bbox of all selected maps, in the chosen projection, or undefined if there were no maps matching the selection.
   */
  getMapsBbox(
    options?: Partial<SelectionOptions & ProjectionOptions>
  ): Bbox | undefined {
    // Note: we can't use the geoMaskBboxes since creating a bbox
    // gives a different result in a different projection

    const projectedGeoMaskPoints = this.#getProjectedGeoMaskPoints(options)

    if (projectedGeoMaskPoints.length === 0) {
      return
    }

    return computeBbox(projectedGeoMaskPoints)
  }

  /**
   * Get the convex hull of the maps in this list
   *
   * The result is returned in lon-lat `EPSG:4326` by default.
   *
   * @param options - Selection and projection options, defaults to all maps, applied mask and current projection
   * @returns The convex hull of all selected maps, in the chosen projection, or undefined if there were no maps matching the selection.
   */
  getMapsConvexHull(
    options?: Partial<SelectionOptions & ProjectionOptions>
  ): Ring | undefined {
    const projectedGeoMaskPoints = this.#getProjectedGeoMaskPoints(options)
    return convexHull(projectedGeoMaskPoints)
  }

  /**
   * Get the z-index of a map
   *
   * @param mapId - Map ID for which to get the z-index
   */
  getMapZIndex(mapId: string): number | undefined {
    return this.zIndices.get(mapId)
  }

  /**
   * Get the default options of the list
   */
  getDefaultOptions(): WarpedMapListOptions<W> & GetWarpedMapOptions<W> {
    // Could we get default options from abstract type <W> instead of WebGL2WarpedMap?
    return mergeOptions(
      this.DEFAULT_WARPED_MAP_LIST_OPTIONS,
      WebGL2WarpedMap.getDefaultOptions() as GetWarpedMapOptions<W>
    )
  }

  /**
   * Get the default options of a map
   *
   * These come from the default option settings for WebGL2WarpedMaps and the map's georeferenced map proporties
   *
   * @param mapId - Map ID for which the options apply
   */
  getMapDefaultOptions(mapId: string): GetWarpedMapOptions<W> | undefined {
    const warpedMap = this.getWarpedMap(mapId)
    return warpedMap?.getDefaultAndGeoreferencedMapOptions() as
      GetWarpedMapOptions<W> | undefined
  }

  /**
   * Get the options of this list
   */
  getOptions(): Partial<WarpedMapListOptions<W>> {
    return this.getListOptions()
  }

  /**
   * Get the options of this list
   */
  getListOptions(): Partial<WarpedMapListOptions<W>> {
    return this.options
  }

  /**
   * Get the map-specific options of a map
   *
   * @param mapId - Map ID for which the options apply
   */
  getMapMapOptions(mapId: string): Partial<GetWarpedMapOptions<W>> | undefined {
    const warpedMaps = this.getWarpedMaps({ mapIds: [mapId] })
    const warpedMap = warpedMaps[0]
    return warpedMap?.mapOptions as Partial<GetWarpedMapOptions<W>>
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
    const warpedMaps = this.getWarpedMaps({ mapIds: [mapId] })
    const warpedMap = warpedMaps[0]
    return warpedMap?.options as GetWarpedMapOptions<W>
  }

  /**
   * Set the options
   *
   * Note: This doesn't set the list options on the maps and doesn't update the maps. This is done using setListOptions().
   * Note: Map-specific options set here will be passed to newly added maps.
   *
   * @param listOptions - List Options
   */
  setOptions(listOptions?: Partial<WarpedMapListOptions<W>>): void {
    this.options = mergeOptions(this.options, listOptions)
    // Also update RTree sunce projectedGeoMask and projectedGeoFullMask changed
    if (listOptions && 'projection' in listOptions) {
      for (const warpedMap of this.getWarpedMaps()) {
        this.#addToOrUpdateRtree(warpedMap)
      }
    }
  }

  /**
   * Set the options of this list
   *
   * Note: Map-specific options set here will be passed to newly added maps.
   *
   * @param listOptions - List Options
   * @param animationOptions - Animation options
   */
  setListOptions(
    listOptions?: Partial<WarpedMapListOptions<W>>,
    animationOptions?: Partial<AnimationOptions>
  ): void {
    this.#setMapsAndListOptionsInternal(
      undefined,
      listOptions,
      animationOptions
    )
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
    if (Array.isArray(firstArgument)) {
      this.#setMapsAndListOptionsInternal(
        (mapId: string) =>
          firstArgument.includes(mapId)
            ? (secondArgument as Partial<GetWarpedMapOptions<W>>)
            : undefined,
        undefined,
        thirdArgument
      )
    } else {
      if (firstArgument === undefined) {
        throw new Error('mapsOptionsCallbackFn is undefined')
      }
      this.#setMapsAndListOptionsInternal(
        firstArgument,
        undefined,
        secondArgument as Partial<AnimationOptions> | undefined
      )
    }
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
    mapIds: string[],
    mapsOptions?: Partial<GetWarpedMapOptions<W>>,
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
    if (Array.isArray(firstArgument)) {
      this.#setMapsAndListOptionsInternal(
        (mapId: string) =>
          firstArgument.includes(mapId)
            ? (secondArgument as Partial<GetWarpedMapOptions<W>>)
            : undefined,
        thirdArgument,
        fourthArgument
      )
    } else {
      if (firstArgument === undefined) {
        throw new Error('mapsOptionsCallbackFn is undefined')
      }
      this.#setMapsAndListOptionsInternal(
        firstArgument,
        secondArgument,
        thirdArgument
      )
    }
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
    if (listOptionKeys === undefined) {
      listOptionKeys = Object.keys(
        WebGL2WarpedMap.getDefaultOptions()
      ) as Array<keyof WebGL2WarpedMapOptions>
    }
    this.setListOptions(
      optionKeysToUndefinedOptions(listOptionKeys) as Partial<
        WarpedMapListOptions<W>
      >,
      animationOptions
    )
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
    const defaultWebGL2WarpedMapOptions = WebGL2WarpedMap.getDefaultOptions()
    const defaultWebGL2WarpedMapOptionKeys = Object.keys(
      defaultWebGL2WarpedMapOptions
    ) as GetWarpedMapOptionKeys<W>
    if (Array.isArray(firstArgument)) {
      if (secondArgument === undefined) {
        secondArgument = defaultWebGL2WarpedMapOptionKeys
      }
      this.setMapsOptions(
        firstArgument,
        optionKeysToUndefinedOptions(
          secondArgument as GetWarpedMapOptionKeys<W>
        ) as Partial<GetWarpedMapOptions<W>>,
        thirdArgument
      )
    } else {
      if (firstArgument === undefined) {
        throw new Error('mapsOptionKeysCallbackFn is undefined')
      }
      const mapOptionKeysCallbackFn = firstArgument as (
        mapId: string
      ) => GetWarpedMapOptionKeys<W>
      this.setMapsOptions(
        (mapId) => {
          let mapOptionKeys = mapOptionKeysCallbackFn(mapId)
          if (mapOptionKeys === undefined) {
            mapOptionKeys = defaultWebGL2WarpedMapOptionKeys
          }
          return optionKeysToUndefinedOptions(mapOptionKeys) as Partial<
            GetWarpedMapOptions<W>
          >
        },
        secondArgument as Partial<AnimationOptions> | undefined
      )
    }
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
    const defaultWebGL2WarpedMapOptions = WebGL2WarpedMap.getDefaultOptions()
    const defaultWebGL2WarpedMapOptionKeys = Object.keys(
      defaultWebGL2WarpedMapOptions
    ) as GetWarpedMapOptionKeys<W>
    if (Array.isArray(firstArgument)) {
      if (secondArgument === undefined) {
        secondArgument = defaultWebGL2WarpedMapOptionKeys
      }
      if (thirdArgument === undefined) {
        thirdArgument = defaultWebGL2WarpedMapOptionKeys
      }
      this.setMapsAndListOptions(
        firstArgument,
        optionKeysToUndefinedOptions(
          secondArgument as GetWarpedMapOptionKeys<W>
        ) as Partial<GetWarpedMapOptions<W>>,
        optionKeysToUndefinedOptions(
          thirdArgument as GetWarpedMapOptionKeys<W>
        ) as Partial<WarpedMapListOptions<W>>,
        fourthArgument as Partial<AnimationOptions>
      )
    } else {
      if (firstArgument === undefined) {
        throw new Error('mapsOptionKeysCallbackFn is undefined')
      }
      const mapOptionKeysCallbackFn = firstArgument as (
        mapId: string
      ) => GetWarpedMapOptionKeys<W>
      if (secondArgument === undefined) {
        secondArgument = defaultWebGL2WarpedMapOptionKeys
      }
      this.setMapsAndListOptions(
        (mapId) => {
          let mapOptionKeys = mapOptionKeysCallbackFn(mapId)
          if (mapOptionKeys === undefined) {
            mapOptionKeys = defaultWebGL2WarpedMapOptionKeys
          }
          return optionKeysToUndefinedOptions(mapOptionKeys) as Partial<
            GetWarpedMapOptions<W>
          >
        },
        optionKeysToUndefinedOptions(
          secondArgument as GetWarpedMapOptionKeys<W>
        ) as Partial<WarpedMapListOptions<W>>,
        thirdArgument as Partial<AnimationOptions> | undefined
      )
    }
  }

  /**
   * Change the z-index of the specified maps to bring them to front
   *
   * @param mapIds - Map IDs
   */
  bringMapsToFront(mapIds: Iterable<string>): void {
    let newZIndex = this.warpedMapsById.size
    for (const mapId of mapIds) {
      if (this.zIndices.has(mapId)) {
        this.zIndices.set(mapId, newZIndex)
        newZIndex++
      }
    }
    this.#removeZIndexHoles()
    this.dispatchEvent(new WarpedMapEvent(WarpedMapEventType.CHANGED))
  }

  /**
   * Change the z-index of the specified maps to send them to back
   *
   * @param mapIds - Map IDs
   */
  sendMapsToBack(mapIds: Iterable<string>): void {
    const mapIdsArray = Array.from(mapIds)
    let newZIndex = -mapIdsArray.length
    for (const mapId of mapIdsArray) {
      if (this.zIndices.has(mapId)) {
        this.zIndices.set(mapId, newZIndex)
        newZIndex++
      }
    }
    this.#removeZIndexHoles()
    this.dispatchEvent(new WarpedMapEvent(WarpedMapEventType.CHANGED))
  }

  /**
   * Change the z-index of the specified maps to bring them forward
   *
   * @param mapIds - Map IDs
   */
  bringMapsForward(mapIds: Iterable<string>): void {
    for (const [mapId, zIndex] of this.zIndices.entries()) {
      this.zIndices.set(mapId, zIndex * 2)
    }
    for (const mapId of mapIds) {
      const zIndex = this.zIndices.get(mapId)
      if (zIndex !== undefined) {
        this.zIndices.set(mapId, zIndex + 3)
      }
    }
    this.#removeZIndexHoles()
    this.dispatchEvent(new WarpedMapEvent(WarpedMapEventType.CHANGED))
  }

  /**
   * Change the zIndex of the specified maps to send them backward
   *
   * @param mapIds - Map IDs
   */
  sendMapsBackward(mapIds: Iterable<string>): void {
    for (const [mapId, zIndex] of this.zIndices.entries()) {
      this.zIndices.set(mapId, zIndex * 2)
    }
    for (const mapId of mapIds) {
      const zIndex = this.zIndices.get(mapId)
      if (zIndex !== undefined) {
        this.zIndices.set(mapId, zIndex - 3)
      }
    }
    this.#removeZIndexHoles()
    this.dispatchEvent(new WarpedMapEvent(WarpedMapEventType.CHANGED))
  }

  /**
   * Order mapIds
   *
   * Use this as anonymous sort function in Array.prototype.sort()
   */
  orderMapIdsByZIndex(mapId0: string, mapId1: string): number {
    const zIndex0 = this.getMapZIndex(mapId0)
    const zIndex1 = this.getMapZIndex(mapId1)
    if (zIndex0 !== undefined && zIndex1 !== undefined) {
      return zIndex0 - zIndex1
    }
    return 0
  }

  clear(): void {
    for (const warpedMap of this.warpedMapsById.values()) {
      this.#removeEventListenersFromWarpedMap(warpedMap)
      warpedMap.destroy()
    }
    this.warpedMapsById = new Map()
    this.zIndices = new Map()
    this.imagesById = new Map()
    this.geoMaskRTree?.clear()
    this.geoFullMaskRTree?.clear()
    this.geoAffineTransformedMaskRTree?.clear()
    this.geoAffineTransformedFullMaskRTree?.clear()
    this.projectedGeoMaskRTree?.clear()
    this.projectedGeoFullMaskRTree?.clear()
    this.projectedGeoAffineTransformedMaskRTree?.clear()
    this.projectedGeoAffineTransformedFullMaskRTree?.clear()

    this.dispatchEvent(new WarpedMapEvent(WarpedMapEventType.CLEARED))
  }

  destroy() {
    this.clear()
  }

  #addGeoreferencedMapInternal(
    georeferencedMap: GeoreferencedMap,
    mapOptions?: Partial<GetWarpedMapOptions<W>>
  ): string {
    const mapId = this.#getOrComputeMapId(georeferencedMap)
    if (this.warpedMapsById.has(mapId)) {
      throw new Error(`A map with ID ${mapId} is already in the list`)
    }

    const warpedMap = this.options.warpedMapFactory(
      mapId,
      georeferencedMap,
      this.options,
      mapOptions
    )

    this.warpedMapsById.set(mapId, warpedMap)
    this.zIndices.set(mapId, this.warpedMapsById.size - 1)
    this.#addToOrUpdateRtree(warpedMap)
    this.#addEventListenersToWarpedMap(warpedMap)
    this.dispatchEvent(
      new WarpedMapEvent(WarpedMapEventType.WARPEDMAPADDED, { mapIds: [mapId] })
    )
    return mapId
  }

  #addGeoreferencedMapsInternal(
    georeferencedMaps: GeoreferencedMap[],
    mapOptions?: Partial<GetWarpedMapOptions<W>>,
    batchOptions?: Partial<BatchOptions>
  ): BatchMapResult[] {
    const results: BatchMapResult[] = []
    for (const [index, georeferencedMap] of georeferencedMaps.entries()) {
      let mapId: string | undefined
      try {
        mapId = this.#addGeoreferencedMapInternal(georeferencedMap, mapOptions)
        results.push({ ok: true, mapId, index })
      } catch (error) {
        const batchError = ensureError(error)

        if (this.#getBatchFailureMode(batchOptions) === 'fail-fast') {
          throw batchError
        }

        this.#dispatchBatchError(batchError, mapId)
        results.push({ ok: false, error: batchError, index, mapId })
      }
    }

    return results
  }

  #removeGeoreferencedMapInternal(georeferencedMap: GeoreferencedMap): string {
    const mapId = this.#getOrComputeMapId(georeferencedMap)
    return this.#removeGeoreferencedMapByIdInternal(mapId)
  }

  #removeGeoreferencedMapByIdInternal(mapId: string): string {
    const warpedMap = this.warpedMapsById.get(mapId)
    if (warpedMap) {
      this.warpedMapsById.delete(mapId)
      this.zIndices.delete(mapId)
      this.#removeFromRtree(warpedMap)
      this.dispatchEvent(
        new WarpedMapEvent(WarpedMapEventType.WARPEDMAPREMOVED, {
          mapIds: [mapId]
        })
      )
      this.#removeZIndexHoles()
      this.#removeEventListenersFromWarpedMap(warpedMap)
      warpedMap.destroy()
    } else {
      throw new Error(`No map found with ID ${mapId}`)
    }
    return mapId
  }

  #removeGeoreferencedMapsInternal(
    georeferencedMaps: GeoreferencedMap[],
    batchOptions?: Partial<BatchOptions>
  ): BatchMapResult[] {
    const results: BatchMapResult[] = []

    for (const [index, georeferencedMap] of georeferencedMaps.entries()) {
      let mapId: string | undefined
      try {
        mapId = this.#getOrComputeMapId(georeferencedMap)
        this.#removeGeoreferencedMapByIdInternal(mapId)
        results.push({ ok: true, mapId, index })
      } catch (error) {
        const batchError = ensureError(error)

        if (this.#getBatchFailureMode(batchOptions) === 'fail-fast') {
          throw batchError
        }

        this.#dispatchBatchError(batchError, mapId)
        results.push({ ok: false, error: batchError, index, mapId })
      }
    }

    return results
  }

  #getBatchFailureMode(batchOptions?: Partial<BatchOptions>) {
    return batchOptions?.failureMode ?? this.options.batchFailureMode
  }

  #dispatchBatchError(error: Error, mapId?: string): void {
    this.dispatchEvent(
      new WarpedMapErrorEvent(
        error,
        mapId ? { mapIds: [mapId] } : undefined,
        WarpedMapEventType.ERROR
      )
    )
  }

  #getOrComputeMapId(georeferencedMap: GeoreferencedMap): string {
    const mapId = georeferencedMap.id || generateChecksum(georeferencedMap)
    return mapId
  }

  #getProjectedGeoMaskPoints(
    options?: Partial<SelectionOptions & ProjectionOptions>
  ): Point[] {
    const warpedMaps = this.getWarpedMaps(options)

    const projectedGeoMaskPoints: Point[] = []
    for (const warpedMap of warpedMaps) {
      projectedGeoMaskPoints.push(...warpedMap.getProjectedGeoMask(options))
    }

    // If a projection is specified in options, project the projectedGeoMaskPoints using projection
    // otherwise (by default) using lonLatProjection
    const projection = options?.projection ?? lonLatProjection
    return projectPoints(
      this.options.projection,
      projection,
      projectedGeoMaskPoints
    )
  }

  /**
   * Internal set map options
   */
  #setMapsAndListOptionsInternal(
    mapsOptionsCallbackFn?: (
      mapId: string
    ) => Partial<GetWarpedMapOptions<W>> | undefined,
    listOptions?: Partial<WarpedMapListOptions<W>>,
    partialAnimationOptions?:
      | (Partial<AnimationOptions> & Partial<AnimationInternalOptions>)
      | undefined
  ): void {
    this.setOptions(listOptions)

    // If there are no maps yet, return
    if (this.warpedMapsById.size === 0) {
      return
    }

    const animationOptions = mergeOptions(
      mergeOptions(
        DEFAULT_ANIMATION_OPTIONS,
        DEFAULT_ANIMATION_INTERNAL_OPTIONS
      ),
      partialAnimationOptions
    )

    // If this function is called in the 'animate' stage.
    // prepare an upcoming change
    // (i.e. mix previous and current warped map properties if the animation is ongoing)
    // TODO: can we omit also executing this when animationOptions.animate is false?
    if (
      (animationOptions.animate && animationOptions.stage == 'animate') ||
      !animationOptions.animate
    ) {
      this.dispatchEvent(
        new WarpedMapEvent(WarpedMapEventType.PREPARECHANGE, {
          mapIds: this.getMapIds()
        })
      )
    }

    // We loop over all warped maps and set the maps options (if there are)
    // and list options (if there are)

    // Animation options:
    //
    // When this function is called with { animate: true }, it sets options in two go's:
    //
    // 1) first the 'pre' stage is run:
    // this function sets all options, exept those to be animated,
    // and fires an immediate change event
    //
    // Then this function calls itself again with the 'animate' stage
    //
    // 2) When the 'animate' stage is run:
    // this function now sets all options, including those that will cause an animation,
    // and fires an animated change event
    //
    // When this function is called with { animate: false }, all options are set
    // and a immedite change event is fired where all options are changed immediately

    let changedOptionKeys = []
    const changedMapIds = []
    for (const warpedMap of this.getWarpedMaps()) {
      let warpedMapChangedOptions = {}
      const mapOptions = mapsOptionsCallbackFn
        ? mapsOptionsCallbackFn(warpedMap.mapId)
        : undefined
      if (animationOptions.animate && animationOptions.stage == 'pre') {
        // If animating and in the 'pre' stage: set all options except those to be animated
        warpedMapChangedOptions = warpedMap.setMapAndListOptions(
          mapOptions,
          listOptions,
          mergePartialOptions(animationOptions, {
            optionKeysToOmit:
              animationOptions.animatedOptions ?? this.options.animatedOptions
          })
        )
      }
      if (
        (animationOptions.animate && animationOptions.stage == 'animate') ||
        !animationOptions.animate
      ) {
        // If animating and in the 'animate' stage, or if not animating: set all options
        warpedMapChangedOptions = warpedMap.setMapAndListOptions(
          mapOptions,
          listOptions,
          animationOptions
        )
      }

      const warpedMapChangedOptionKeys = Object.keys(warpedMapChangedOptions)
      if (warpedMapChangedOptionKeys.length > 0) {
        changedOptionKeys.push(...warpedMapChangedOptionKeys)
        changedMapIds.push(warpedMap.mapId)
      }

      // Update RTree if necessary
      if (
        this.options.rtreeUpdatedOptions.some(
          (option) => option in warpedMapChangedOptions
        )
      ) {
        this.#addToOrUpdateRtree(warpedMap)
      }
    }

    // Make option keys unique
    changedOptionKeys = Array.from(new Set(changedOptionKeys))

    if (
      (animationOptions.animate && animationOptions.stage == 'pre') ||
      !animationOptions.animate
    ) {
      // If animating and in the 'pre' stage, or if not animating: finish by firing a direct change
      if (changedOptionKeys.length > 0) {
        this.dispatchEvent(
          new WarpedMapEvent(WarpedMapEventType.IMMEDIATECHANGE, {
            mapIds: changedMapIds,
            optionKeys: changedOptionKeys
          })
        )
      }

      if (animationOptions.animate && animationOptions.stage == 'pre') {
        // If animating and in the 'pre' stage:
        // call this function again but now all options and with animation
        this.#setMapsAndListOptionsInternal(
          mapsOptionsCallbackFn,
          listOptions,
          mergePartialOptions(animationOptions, {
            stage: 'animate'
          } as { stage: AnimationStage })
        )
      }
    }
    if (animationOptions.animate && animationOptions.stage == 'animate') {
      // If animating and in the 'animate' stage:
      // finish by firing the animation
      if (changedOptionKeys.length > 0) {
        this.dispatchEvent(
          new WarpedMapEvent(WarpedMapEventType.ANIMATEDCHANGE, {
            mapIds: changedMapIds,
            optionKeys: changedOptionKeys,
            animationOptions: animationOptions
          })
        )
      }
    }
  }

  #addToOrUpdateRtree(warpedMap: W): void {
    this.#removeFromRtree(warpedMap)
    if (this.geoMaskRTree) {
      this.geoMaskRTree.addItem(warpedMap.mapId, [warpedMap.geoMask])
    }
    if (this.geoFullMaskRTree) {
      this.geoFullMaskRTree.addItem(warpedMap.mapId, [warpedMap.geoFullMask])
    }
    if (this.geoAffineTransformedMaskRTree) {
      this.geoAffineTransformedMaskRTree.addItem(warpedMap.mapId, [
        projectPoints(
          warpedMap.projection,
          lonLatProjection,
          affineTransformPoints(
            warpedMap.projectedGeoAffineTransform,
            warpedMap.projectedGeoMask
          )
        )
      ])
    }
    if (this.geoAffineTransformedFullMaskRTree) {
      this.geoAffineTransformedFullMaskRTree.addItem(warpedMap.mapId, [
        projectPoints(
          warpedMap.projection,
          lonLatProjection,
          affineTransformPoints(
            warpedMap.projectedGeoAffineTransform,
            warpedMap.projectedGeoFullMask
          )
        )
      ])
    }
    if (this.projectedGeoMaskRTree) {
      this.projectedGeoMaskRTree.addItem(warpedMap.mapId, [
        warpedMap.projectedGeoMask
      ])
    }
    if (this.projectedGeoFullMaskRTree) {
      this.projectedGeoFullMaskRTree.addItem(warpedMap.mapId, [
        warpedMap.projectedGeoFullMask
      ])
    }
    if (this.projectedGeoAffineTransformedMaskRTree) {
      this.projectedGeoAffineTransformedMaskRTree.addItem(warpedMap.mapId, [
        affineTransformPoints(
          warpedMap.projectedGeoAffineTransform,
          warpedMap.projectedGeoMask
        )
      ])
    }
    if (this.projectedGeoAffineTransformedFullMaskRTree) {
      this.projectedGeoAffineTransformedFullMaskRTree.addItem(warpedMap.mapId, [
        affineTransformPoints(
          warpedMap.projectedGeoAffineTransform,
          warpedMap.projectedGeoFullMask
        )
      ])
    }
  }

  #getMapIdsFromBbox(bbox: Bbox, getBbox: (warpedMap: W) => Bbox): string[] {
    return Array.from(this.warpedMapsById.values())
      .filter((warpedMap) => doBboxesIntersect(bbox, getBbox(warpedMap)))
      .map((warpedMap) => warpedMap.mapId)
  }

  #getMapIdsFromPoint(
    point: Point,
    getBbox: (warpedMap: W) => Bbox,
    getMask: (warpedMap: W) => Ring
  ): string[] {
    return Array.from(this.warpedMapsById.values())
      .filter(
        (warpedMap) =>
          pointInBbox(point, getBbox(warpedMap)) &&
          inside(point, closePolygon([getMask(warpedMap)]))
      )
      .map((warpedMap) => warpedMap.mapId)
  }

  #removeFromRtree(warpedMap: W): void {
    if (this.geoMaskRTree) {
      this.geoMaskRTree.removeItem(warpedMap.mapId)
    }
    if (this.geoFullMaskRTree) {
      this.geoFullMaskRTree.removeItem(warpedMap.mapId)
    }
    if (this.geoAffineTransformedMaskRTree) {
      this.geoAffineTransformedMaskRTree.removeItem(warpedMap.mapId)
    }
    if (this.geoAffineTransformedFullMaskRTree) {
      this.geoAffineTransformedFullMaskRTree.removeItem(warpedMap.mapId)
    }
    if (this.projectedGeoMaskRTree) {
      this.projectedGeoMaskRTree.removeItem(warpedMap.mapId)
    }
    if (this.projectedGeoFullMaskRTree) {
      this.projectedGeoFullMaskRTree.removeItem(warpedMap.mapId)
    }
    if (this.projectedGeoAffineTransformedMaskRTree) {
      this.projectedGeoAffineTransformedMaskRTree.removeItem(warpedMap.mapId)
    }
    if (this.projectedGeoAffineTransformedFullMaskRTree) {
      this.projectedGeoAffineTransformedFullMaskRTree.removeItem(
        warpedMap.mapId
      )
    }
  }

  #removeZIndexHoles(): void {
    const sortedZIndices = [...this.zIndices.entries()].sort(
      (entryA, entryB) => entryA[1] - entryB[1]
    )
    let zIndex = 0
    for (const entry of sortedZIndices) {
      const mapId = entry[0]
      this.zIndices.set(mapId, zIndex)
      zIndex++
    }
  }

  // This function and the listeners below transform an IMAGELOADED event by a WarpedMap
  // to an IMAGELOADED of the WarpedMapList, which is listened to in the Renderer
  #imageLoaded(mapId: string) {
    this.dispatchEvent(
      new WarpedMapEvent(WarpedMapEventType.IMAGELOADED, {
        mapIds: [mapId]
      })
    )
  }

  #imageInfoFetchError(mapId: string, event: Event) {
    if (event instanceof WarpedMapEvent) {
      this.dispatchEvent(
        new WarpedMapErrorEvent(
          ensureError(event.error),
          {
            ...event.data,
            mapIds: [mapId]
          },
          WarpedMapEventType.IMAGEINFOFETCHERROR
        )
      )
    }
  }

  #addEventListenersToWarpedMap(warpedMap: W) {
    const boundImageLoaded = this.#imageLoaded.bind(this, warpedMap.mapId)
    const boundImageInfoFetchError = this.#imageInfoFetchError.bind(
      this,
      warpedMap.mapId
    )
    this.#boundImageLoadedByMapId.set(warpedMap.mapId, boundImageLoaded)
    this.#boundImageInfoFetchErrorByMapId.set(
      warpedMap.mapId,
      boundImageInfoFetchError
    )

    warpedMap.addEventListener(WarpedMapEventType.IMAGELOADED, boundImageLoaded)
    warpedMap.addEventListener(
      WarpedMapEventType.IMAGEINFOFETCHERROR,
      boundImageInfoFetchError
    )
  }

  #removeEventListenersFromWarpedMap(warpedMap: W) {
    const boundImageLoaded = this.#boundImageLoadedByMapId.get(warpedMap.mapId)
    if (boundImageLoaded) {
      warpedMap.removeEventListener(
        WarpedMapEventType.IMAGELOADED,
        boundImageLoaded
      )
      this.#boundImageLoadedByMapId.delete(warpedMap.mapId)
    }

    const boundImageInfoFetchError = this.#boundImageInfoFetchErrorByMapId.get(
      warpedMap.mapId
    )
    if (boundImageInfoFetchError) {
      warpedMap.removeEventListener(
        WarpedMapEventType.IMAGEINFOFETCHERROR,
        boundImageInfoFetchError
      )
      this.#boundImageInfoFetchErrorByMapId.delete(warpedMap.mapId)
    }
  }
}
