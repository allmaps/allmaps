import {
  doBboxesIntersect,
  mergePartialOptions,
  affineTransformPoint,
  invertAffineTransform
} from '@allmaps/stdlib'
import { isEqualProjection } from '@allmaps/project'

import { BaseRenderer } from './BaseRenderer.js'
import { Viewport } from '../viewport/Viewport.js'
import {
  createTriangulatedWarpedMapFactory,
  TriangulatedWarpedMap
} from '../maps/TriangulatedWarpedMap.js'
import {
  CacheableRawJpegTile,
  type RawJpegData
} from '../tilecache/CacheableRawJpegTile.js'

import type { BaseRenderOptions, Renderer } from '../shared/types.js'
import type { CachedTile } from '../tilecache/CacheableTile.js'

// Type for the WASM module
type WasmModule = {
  RenderContext: {
    new (
      outputWidth: number,
      outputHeight: number,
      backgroundRed: number,
      backgroundGreen: number,
      backgroundBlue: number,
      hasBackground: boolean
    ): WasmRenderContext
  }
  decode_jpeg_test(jpegBytes: Uint8Array): { width: number; height: number }
  encode_rgba_to_png(
    pixels: Uint8Array,
    width: number,
    height: number
  ): Uint8Array
  encode_rgba_to_webp(
    pixels: Uint8Array,
    width: number,
    height: number
  ): Uint8Array
  encode_rgba_to_jpeg(
    pixels: Uint8Array,
    width: number,
    height: number,
    quality: number
  ): Uint8Array
  render_warped_tile_rgba(
    jpeg_tiles: Uint8Array,
    tile_offsets: Uint32Array,
    tile_widths: Uint32Array,
    tile_heights: Uint32Array,
    tile_columns: Float64Array,
    tile_rows: Float64Array,
    tile_scale_factors: Float64Array,
    tile_original_widths: Float64Array,
    tile_original_heights: Float64Array,
    transform_type: string,
    transform_args: Float64Array,
    source_points: Float64Array,
    source_mid_point: Float64Array,
    destination_mid_point: Float64Array,
    mask_polygon: Float64Array,
    canvas_to_geo: Float64Array,
    output_width: number,
    output_height: number
  ): Uint8Array
  render_warped_triangles_rgba(
    jpeg_tiles: Uint8Array,
    tile_offsets: Uint32Array,
    tile_widths: Uint32Array,
    tile_heights: Uint32Array,
    tile_columns: Float64Array,
    tile_rows: Float64Array,
    tile_scale_factors: Float64Array,
    tile_original_widths: Float64Array,
    tile_original_heights: Float64Array,
    resource_triangle_points: Float64Array,
    canvas_triangle_points: Float64Array,
    triangle_inside: Uint8Array,
    output_width: number,
    output_height: number
  ): Uint8Array
  render_warped_tile_rgba_direct(
    rgba_tiles: Uint8Array,
    tile_offsets: Uint32Array,
    tile_widths: Uint32Array,
    tile_heights: Uint32Array,
    tile_columns: Float64Array,
    tile_rows: Float64Array,
    tile_scale_factors: Float64Array,
    tile_original_widths: Float64Array,
    tile_original_heights: Float64Array,
    transform_type: string,
    transform_args: Float64Array,
    source_points: Float64Array,
    source_mid_point: Float64Array,
    destination_mid_point: Float64Array,
    mask_polygon: Float64Array,
    canvas_to_geo: Float64Array,
    output_width: number,
    output_height: number
  ): Uint8Array
  render_warped_tile(
    jpeg_tiles: Uint8Array,
    tile_offsets: Uint32Array,
    tile_widths: Uint32Array,
    tile_heights: Uint32Array,
    tile_columns: Float64Array,
    tile_rows: Float64Array,
    tile_scale_factors: Float64Array,
    tile_original_widths: Float64Array,
    tile_original_heights: Float64Array,
    transform_type: string,
    transform_args: Float64Array,
    source_points: Float64Array,
    source_mid_point: Float64Array,
    destination_mid_point: Float64Array,
    mask_polygon: Float64Array,
    canvas_to_geo: Float64Array,
    output_width: number,
    output_height: number
  ): Uint8Array
  render_warped_tile_webp(
    jpeg_tiles: Uint8Array,
    tile_offsets: Uint32Array,
    tile_widths: Uint32Array,
    tile_heights: Uint32Array,
    tile_columns: Float64Array,
    tile_rows: Float64Array,
    tile_scale_factors: Float64Array,
    tile_original_widths: Float64Array,
    tile_original_heights: Float64Array,
    transform_type: string,
    transform_args: Float64Array,
    source_points: Float64Array,
    source_mid_point: Float64Array,
    destination_mid_point: Float64Array,
    mask_polygon: Float64Array,
    canvas_to_geo: Float64Array,
    output_width: number,
    output_height: number
  ): Uint8Array
  render_warped_tile_jpeg(
    jpeg_tiles: Uint8Array,
    tile_offsets: Uint32Array,
    tile_widths: Uint32Array,
    tile_heights: Uint32Array,
    tile_columns: Float64Array,
    tile_rows: Float64Array,
    tile_scale_factors: Float64Array,
    tile_original_widths: Float64Array,
    tile_original_heights: Float64Array,
    transform_type: string,
    transform_args: Float64Array,
    source_points: Float64Array,
    source_mid_point: Float64Array,
    destination_mid_point: Float64Array,
    mask_polygon: Float64Array,
    canvas_to_geo: Float64Array,
    output_width: number,
    output_height: number,
    quality: number
  ): Uint8Array
}

type WasmRenderContext = {
  set_interpolation(interpolation: Interpolation): void
  render_warped_tile_rgba(
    jpeg_tiles: Uint8Array,
    tile_offsets: Uint32Array,
    tile_widths: Uint32Array,
    tile_heights: Uint32Array,
    tile_columns: Float64Array,
    tile_rows: Float64Array,
    tile_scale_factors: Float64Array,
    tile_original_widths: Float64Array,
    tile_original_heights: Float64Array,
    transform_type: string,
    transform_args: Float64Array,
    source_points: Float64Array,
    source_mid_point: Float64Array,
    destination_mid_point: Float64Array,
    mask_polygon: Float64Array,
    canvas_to_geo: Float64Array,
    render_min_x: number,
    render_min_y: number,
    render_max_x: number,
    render_max_y: number
  ): void
  render_warped_triangles_rgba(
    jpeg_tiles: Uint8Array,
    tile_offsets: Uint32Array,
    tile_widths: Uint32Array,
    tile_heights: Uint32Array,
    tile_columns: Float64Array,
    tile_rows: Float64Array,
    tile_scale_factors: Float64Array,
    tile_original_widths: Float64Array,
    tile_original_heights: Float64Array,
    resource_triangle_points: Float64Array,
    canvas_triangle_points: Float64Array,
    triangle_inside: Uint8Array,
    render_min_x: number,
    render_min_y: number,
    render_max_x: number,
    render_max_y: number
  ): void
  encode_png(): Uint8Array
  rgba(): Uint8Array
  encode_webp(): Uint8Array
  encode_jpeg(quality: number): Uint8Array
}

export type EncodedOutputFormat = 'png' | 'webp' | 'jpeg'
export type OutputFormat = EncodedOutputFormat | 'rgba'
export type Interpolation = 'bilinear' | 'cubic'

/**
 * Class that renders WarpedMaps using WASM with raw JPEG tiles
 * Caches raw JPEG bytes and decodes them in WASM for maximum performance
 */
export class WasmRenderer
  extends BaseRenderer<TriangulatedWarpedMap, RawJpegData>
  implements Renderer
{
  wasmModule: WasmModule
  outputFormat: OutputFormat
  interpolation: Interpolation
  backgroundColor?: [number, number, number]

  constructor(
    wasmModule: WasmModule,
    options?: Partial<BaseRenderOptions<TriangulatedWarpedMap>> & {
      outputFormat?: OutputFormat
      interpolation?: Interpolation
      backgroundColor?: [number, number, number]
    }
  ) {
    // Create factory function for raw JPEG tiles
    const decodeJpegForDimensions = (jpegBytes: Uint8ClampedArray) => {
      return wasmModule.decode_jpeg_test(new Uint8Array(jpegBytes))
    }

    super(
      CacheableRawJpegTile.createFactory(decodeJpegForDimensions),
      mergePartialOptions(options, {
        warpedMapFactory: createTriangulatedWarpedMapFactory()
      })
    )
    this.wasmModule = wasmModule
    this.outputFormat = options?.outputFormat || 'png'
    this.interpolation = options?.interpolation || 'bilinear'
    this.backgroundColor = options?.backgroundColor

    // Note: WASM module should be initialized by the caller before passing to constructor
  }

  /**
   * Render the map for a given viewport using WASM.
   *
   * @param viewport - the viewport to render
   */
  async render(viewport: Viewport): Promise<Uint8Array> {
    this.viewport = viewport
    this.assureProjection()

    // Reprojected maps use triangles and do not need WASM coefficients.
    for (const map of this.warpedMapList.getWarpedMaps({
      projectedGeoBbox: viewport.projectedGeoRectangleBbox,
      onlyVisible: true,
      sorted: false
    })) {
      if (
        map.transformationType === 'affineMls' &&
        isEqualProjection(map.internalProjection, viewport.projection) &&
        this.#getCanvasRenderBounds(map, ...viewport.canvasSize)
      ) {
        throw new Error('The WASM renderer does not support affine MLS')
      }
    }

    await Promise.allSettled(this.loadMissingImagesInViewport())

    this.requestFetchableTiles()
    await this.tileCache.allRequestedTilesLoaded()

    const outputWidth = viewport.canvasSize[0]
    const outputHeight = viewport.canvasSize[1]
    const [backgroundRed, backgroundGreen, backgroundBlue] = this
      .backgroundColor || [0, 0, 0]
    const renderContext = new this.wasmModule.RenderContext(
      outputWidth,
      outputHeight,
      backgroundRed,
      backgroundGreen,
      backgroundBlue,
      Boolean(this.backgroundColor)
    )
    renderContext.set_interpolation(this.interpolation)

    // Get canvas-to-projected-geo transform (same for all maps)
    const projectedGeoToCanvasAffineTransform =
      viewport.projectedGeoToCanvasAffineTransform
    const canvasToProjectedGeoAffineTransform = new Float64Array(
      invertAffineTransform(projectedGeoToCanvasAffineTransform)
    )

    // Iterate over all warped maps and render each that intersects the viewport
    for (const warpedMap of this.warpedMapList.getWarpedMaps()) {
      // Hidden maps can retain tiles while fading out, but affine MLS has
      // no WASM coefficients to render from those tiles.
      if (!warpedMap.visible && warpedMap.transformationType === 'affineMls') {
        continue
      }

      // Check if this map intersects the viewport
      if (
        !doBboxesIntersect(
          viewport.projectedGeoRectangleBbox,
          warpedMap.projectedGeoMaskBbox
        )
      ) {
        continue
      }

      // Get tiles for this map
      const cachedTiles = this.tileCache.getMapCachedTiles(warpedMap.mapId)
      if (cachedTiles.length === 0) {
        continue
      }

      const renderBounds = this.#getCanvasRenderBounds(
        warpedMap,
        outputWidth,
        outputHeight
      )
      if (!renderBounds) {
        continue
      }

      const shouldUseTriangleRenderer = !isEqualProjection(
        warpedMap.internalProjection,
        viewport.projection
      )

      if (shouldUseTriangleRenderer) {
        this.#renderMapWithTrianglesInto(
          warpedMap,
          cachedTiles,
          renderContext,
          outputWidth,
          outputHeight,
          renderBounds
        )
      } else {
        this.#renderMapInto(
          warpedMap,
          cachedTiles,
          canvasToProjectedGeoAffineTransform,
          renderContext,
          outputWidth,
          outputHeight,
          renderBounds
        )
      }
    }

    // Encode output based on format
    if (this.outputFormat === 'rgba') {
      return renderContext.rgba()
    } else if (this.outputFormat === 'webp') {
      return renderContext.encode_webp()
    } else if (this.outputFormat === 'jpeg') {
      return renderContext.encode_jpeg(85)
    } else {
      return renderContext.encode_png()
    }
  }

  #getCanvasRenderBounds(
    warpedMap: TriangulatedWarpedMap,
    outputWidth: number,
    outputHeight: number
  ) {
    if (!this.viewport) {
      throw new Error('Cannot render without viewport')
    }

    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity

    for (const projectedGeoPoint of warpedMap.projectedGeoMask) {
      const canvasPoint = affineTransformPoint(
        this.viewport.projectedGeoToCanvasAffineTransform,
        projectedGeoPoint
      )

      minX = Math.min(minX, canvasPoint[0])
      minY = Math.min(minY, canvasPoint[1])
      maxX = Math.max(maxX, canvasPoint[0])
      maxY = Math.max(maxY, canvasPoint[1])
    }

    const renderMinX = Math.max(0, Math.floor(minX))
    const renderMinY = Math.max(0, Math.floor(minY))
    const renderMaxX = Math.min(outputWidth, Math.ceil(maxX))
    const renderMaxY = Math.min(outputHeight, Math.ceil(maxY))

    if (renderMinX >= renderMaxX || renderMinY >= renderMaxY) {
      return
    }

    return {
      minX: renderMinX,
      minY: renderMinY,
      maxX: renderMaxX,
      maxY: renderMaxY
    }
  }

  /**
   * Render a single map using WASM with raw JPEG tiles
   * WASM decodes JPEG natively - no JavaScript decoding needed!
   */
  #getTileBuffers(cachedTiles: CachedTile<RawJpegData>[]) {
    const jpegBuffers: Uint8Array[] = []
    const tileWidths: number[] = []
    const tileHeights: number[] = []
    const tileColumns: number[] = []
    const tileRows: number[] = []
    const tileScaleFactors: number[] = []
    const tileOriginalWidths: number[] = []
    const tileOriginalHeights: number[] = []

    for (const cachedTile of cachedTiles) {
      const tile = cachedTile.fetchableTile.tile
      const rawJpegData = cachedTile.data

      jpegBuffers.push(new Uint8Array(rawJpegData.jpegBytes))

      tileColumns.push(tile.column)
      tileRows.push(tile.row)
      tileScaleFactors.push(tile.tileZoomLevel.scaleFactor)
      tileOriginalWidths.push(tile.tileZoomLevel.originalWidth)
      tileOriginalHeights.push(tile.tileZoomLevel.originalHeight)
      tileWidths.push(rawJpegData.width)
      tileHeights.push(rawJpegData.height)
    }

    const totalLength = jpegBuffers.reduce((sum, buf) => sum + buf.length, 0)
    const concatenatedJpeg = new Uint8Array(totalLength)
    const tileOffsets = new Uint32Array(jpegBuffers.length)
    let offset = 0
    for (let i = 0; i < jpegBuffers.length; i++) {
      tileOffsets[i] = offset
      concatenatedJpeg.set(jpegBuffers[i], offset)
      offset += jpegBuffers[i].length
    }

    return {
      concatenatedJpeg,
      tileOffsets,
      tileWidths: new Uint32Array(tileWidths),
      tileHeights: new Uint32Array(tileHeights),
      tileColumns: new Float64Array(tileColumns),
      tileRows: new Float64Array(tileRows),
      tileScaleFactors: new Float64Array(tileScaleFactors),
      tileOriginalWidths: new Float64Array(tileOriginalWidths),
      tileOriginalHeights: new Float64Array(tileOriginalHeights)
    }
  }

  async #renderMap(
    warpedMap: TriangulatedWarpedMap,
    cachedTiles: CachedTile<RawJpegData>[],
    canvasToGeo: Float64Array,
    outputWidth: number,
    outputHeight: number
  ): Promise<Uint8ClampedArray> {
    const {
      concatenatedJpeg,
      tileOffsets,
      tileWidths,
      tileHeights,
      tileColumns,
      tileRows,
      tileScaleFactors,
      tileOriginalWidths,
      tileOriginalHeights
    } = this.#getTileBuffers(cachedTiles)

    // Extract transformation
    const transformer = warpedMap.projectedTransformer
    const transformation = transformer.getToResourceTransformation()
    const { weights, sourcePoints, sourceMidPoint, destinationMidPoint } =
      transformation.getTransformationDataAsFloat64Array()
    const transformType = transformation.type

    // Get resource mask
    const maskPolygon = new Float64Array(
      warpedMap.resourceMask.flatMap((p: [number, number]) => [p[0], p[1]])
    )

    // Call WASM renderer with raw JPEG tiles - WASM decodes them!
    // This is 3.1× faster than JavaScript JPEG decoding
    const rgbaPixels = this.wasmModule.render_warped_tile_rgba(
      concatenatedJpeg,
      tileOffsets,
      tileWidths,
      tileHeights,
      tileColumns,
      tileRows,
      tileScaleFactors,
      tileOriginalWidths,
      tileOriginalHeights,
      transformType,
      weights,
      sourcePoints,
      sourceMidPoint,
      destinationMidPoint,
      maskPolygon,
      canvasToGeo,
      outputWidth,
      outputHeight
    )

    return new Uint8ClampedArray(rgbaPixels)
  }

  #renderMapInto(
    warpedMap: TriangulatedWarpedMap,
    cachedTiles: CachedTile<RawJpegData>[],
    canvasToProjectedGeoAffineTransform: Float64Array,
    renderContext: WasmRenderContext,
    outputWidth: number,
    outputHeight: number,
    renderBounds: { minX: number; minY: number; maxX: number; maxY: number }
  ) {
    const {
      concatenatedJpeg,
      tileOffsets,
      tileWidths,
      tileHeights,
      tileColumns,
      tileRows,
      tileScaleFactors,
      tileOriginalWidths,
      tileOriginalHeights
    } = this.#getTileBuffers(cachedTiles)

    const transformer = warpedMap.projectedTransformer
    const transformation = transformer.getToResourceTransformation()
    const { weights, sourcePoints, sourceMidPoint, destinationMidPoint } =
      transformation.getTransformationDataAsFloat64Array()
    const transformType = transformation.type

    const maskPolygon = new Float64Array(
      warpedMap.resourceMask.flatMap((p: [number, number]) => [p[0], p[1]])
    )

    renderContext.render_warped_tile_rgba(
      concatenatedJpeg,
      tileOffsets,
      tileWidths,
      tileHeights,
      tileColumns,
      tileRows,
      tileScaleFactors,
      tileOriginalWidths,
      tileOriginalHeights,
      transformType,
      weights,
      sourcePoints,
      sourceMidPoint,
      destinationMidPoint,
      maskPolygon,
      canvasToProjectedGeoAffineTransform,
      renderBounds.minX,
      renderBounds.minY,
      renderBounds.maxX,
      renderBounds.maxY
    )
  }

  async #renderMapWithTriangles(
    warpedMap: TriangulatedWarpedMap,
    cachedTiles: CachedTile<RawJpegData>[],
    outputWidth: number,
    outputHeight: number
  ): Promise<Uint8ClampedArray> {
    const {
      concatenatedJpeg,
      tileOffsets,
      tileWidths,
      tileHeights,
      tileColumns,
      tileRows,
      tileScaleFactors,
      tileOriginalWidths,
      tileOriginalHeights
    } = this.#getTileBuffers(cachedTiles)

    const resourceTrianglePoints = new Float64Array(
      warpedMap.resourceTrianglePoints.flatMap((point) => [point[0], point[1]])
    )

    const canvasTrianglePoints = new Float64Array(
      warpedMap.projectedGeoTrianglePoints.flatMap((point) => {
        if (!this.viewport) {
          throw new Error('Cannot render without viewport')
        }
        const canvasPoint = affineTransformPoint(
          this.viewport.projectedGeoToCanvasAffineTransform,
          point
        )
        return [canvasPoint[0], canvasPoint[1]]
      })
    )

    const triangleInside = new Uint8Array(
      warpedMap.trianglePointsInside
        .filter((_inside, index) => index % 3 === 0)
        .map((inside) => (inside ? 1 : 0))
    )

    const rgbaPixels = this.wasmModule.render_warped_triangles_rgba(
      concatenatedJpeg,
      tileOffsets,
      tileWidths,
      tileHeights,
      tileColumns,
      tileRows,
      tileScaleFactors,
      tileOriginalWidths,
      tileOriginalHeights,
      resourceTrianglePoints,
      canvasTrianglePoints,
      triangleInside,
      outputWidth,
      outputHeight
    )

    return new Uint8ClampedArray(rgbaPixels)
  }

  #renderMapWithTrianglesInto(
    warpedMap: TriangulatedWarpedMap,
    cachedTiles: CachedTile<RawJpegData>[],
    renderContext: WasmRenderContext,
    outputWidth: number,
    outputHeight: number,
    renderBounds: { minX: number; minY: number; maxX: number; maxY: number }
  ) {
    const {
      concatenatedJpeg,
      tileOffsets,
      tileWidths,
      tileHeights,
      tileColumns,
      tileRows,
      tileScaleFactors,
      tileOriginalWidths,
      tileOriginalHeights
    } = this.#getTileBuffers(cachedTiles)

    const resourceTrianglePoints = new Float64Array(
      warpedMap.resourceTrianglePoints.flatMap((point) => [point[0], point[1]])
    )

    const canvasTrianglePoints = new Float64Array(
      warpedMap.projectedGeoTrianglePoints.flatMap((point) => {
        if (!this.viewport) {
          throw new Error('Cannot render without viewport')
        }
        const canvasPoint = affineTransformPoint(
          this.viewport.projectedGeoToCanvasAffineTransform,
          point
        )
        return [canvasPoint[0], canvasPoint[1]]
      })
    )

    const triangleInside = new Uint8Array(
      warpedMap.trianglePointsInside
        .filter((_inside, index) => index % 3 === 0)
        .map((inside) => (inside ? 1 : 0))
    )

    renderContext.render_warped_triangles_rgba(
      concatenatedJpeg,
      tileOffsets,
      tileWidths,
      tileHeights,
      tileColumns,
      tileRows,
      tileScaleFactors,
      tileOriginalWidths,
      tileOriginalHeights,
      resourceTrianglePoints,
      canvasTrianglePoints,
      triangleInside,
      renderBounds.minX,
      renderBounds.minY,
      renderBounds.maxX,
      renderBounds.maxY
    )
  }

  /**
   * Encode RGBA pixels to PNG using WASM
   */
  #encodePNG(
    pixels: Uint8ClampedArray,
    width: number,
    height: number
  ): Uint8Array {
    return this.wasmModule.encode_rgba_to_png(
      new Uint8Array(pixels),
      width,
      height
    )
  }

  /**
   * Encode RGBA pixels to WebP using WASM
   */
  #encodeWebP(
    pixels: Uint8ClampedArray,
    width: number,
    height: number
  ): Uint8Array {
    return this.wasmModule.encode_rgba_to_webp(
      new Uint8Array(pixels),
      width,
      height
    )
  }

  /**
   * Encode RGBA pixels to JPEG using WASM
   */
  #encodeJPEG(
    pixels: Uint8ClampedArray,
    width: number,
    height: number,
    quality: number = 85
  ): Uint8Array {
    return this.wasmModule.encode_rgba_to_jpeg(
      new Uint8Array(pixels),
      width,
      height,
      quality
    )
  }
}
