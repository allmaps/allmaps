import proj4 from 'proj4'

import {
  computeBbox,
  bboxToCenter,
  bboxToRectangle,
  bboxToSize,
  sizesToScale,
  bufferBboxByRatio,
  scaleSize,
  rotatePoints,
  translatePoints,
  sizeToResolution,
  sizeToBbox,
  sizeToCenter,
  scalePoint,
  sizeToRectangle,
  midPoint,
  scalePoints,
  rotatePoint,
  mergeOptions,
  mergePartialOptions,
  composeAffineTransform,
  multiplyAffineTransform,
  affineTransformToMatrix4,
  invertAffineTransform,
  affineTransformPoints,
  identityAffineTransform
} from '@allmaps/stdlib'
import { lonLatProjection, webMercatorProjection } from '@allmaps/project'

import { WarpedMapList } from '../maps/WarpedMapList.js'

import type {
  Point,
  Rectangle,
  Size,
  Bbox,
  AffineTransform,
  Matrix4,
  Fit,
  Polygon
} from '@allmaps/types'

import type { Projection } from '@allmaps/project'

import type { WarpedMap } from '../maps/WarpedMap.js'
import type { ProjectionOptions, SelectionOptions } from '../shared/types.js'

export type ViewportOptions = {
  rotation: number
  devicePixelRatio: number
  /** Optional projection of a flat map through the host camera. */
  perspective?: {
    projectedGeoRectangle: Rectangle
    projectedGeoToWorld: AffineTransform
    worldToClip: Matrix4
  }
} & ProjectionOptions

export type ZoomOptions = {
  zoom: number
}

export type FitOptions = {
  fit: Fit
}

const defaultViewportOptions = {
  rotation: 0,
  devicePixelRatio: 1,
  projection: webMercatorProjection
} as ViewportOptions

const defaultZoomOptions = {
  zoom: 1
} as ZoomOptions

const defaultFitOptions = {
  fit: 'contain'
} as FitOptions

/**
 * The viewport describes the view on the rendered map.
 * @property geoCenter - Center point of the viewport, in longitude/latitude coordinates.
 * @property geoRectangle - Rotated rectangle (possibly quadrilateral) of the viewport point, in longitude/latitude coordinates.
 * @property geoSize - Size of the viewport in longitude/latitude coordinates, as [width, height]. (This is the size of the bounding box of the rectangle, since longitude/latitude only makes sense in that case).
 * @property geoResolution - Resolution of the viewport in longitude/latitude coordinates, as width * height. (This is the size of the bounding box of the rectangle, since longitude/latitude only makes sense in that case).
 * @property geoRectangleBbox - Bounding box of the rotated rectangle of the viewport, in longitude/latitude coordinates.
 * @property projectedGeoCenter - Center point of the viewport, in projected geospatial coordinates.
 * @property projectedGeoRectangle - Rotated rectangle of the viewport point, in projected geospatial coordinates.
 * @property projectedGeoSize - Size of the viewport in projected geospatial coordinates, as [width, height]. (This is not the size of the bounding box of the rotated rectangle, but the width and hight of the rectangle).
 * @property projectedGeoResolution - Resolution of the viewport in projected geospatial coordinates, as width * height. (This is not the size of the bounding box of the rotated rectangle, but the width and hight of the rectangle).
 * @property projectedGeoRectangleBbox - Bounding box of the rotated rectangle of the viewport, in projected geospatial coordinates.
 * @property rotation - Rotation of the viewport with respect to the projected coordinate system.
 * @property projectedGeoPerViewportScale - Scale of the viewport, in projected geospatial coordinates per viewport pixel.
 * @property viewportCenter - Center point of the viewport, in viewport pixels.
 * @property viewportRectangle - Rectangle of the viewport point, in viewport pixels.
 * @property viewportSize - Size of the viewport in viewport pixels, as [width, height].
 * @property viewportResolution - Resolution of the viewport in viewport pixels, as width * height.
 * @property viewportBbox - Bounding box of the viewport, in viewport pixels.
 * @property devicePixelRatio - The devicePixelRatio of the viewport.
 * @property canvasCenter - Center point of the canvas, in canvas pixels.
 * @property canvasRectangle - Rectangle of the canvas, in canvas pixels.
 * @property canvasSize - Size of the canvas in canvas pixels (viewportSize*devicePixelRatio), as [width, height].
 * @property canvasResolution - Resolution of the canvas in canvas pixels (viewportSize*devicePixelRatio), as width * height.
 * @property canvasBbox - Bounding box of the canvas, in canvas pixels.
 * @property projectedGeoPerCanvasScale - Scale of the viewport, in projected geospatial coordinates per canvas pixel (projectedGeoPerViewportScale/devicePixelRatio).
 * @property projectedGeoToViewportAffineTransform - Affine Transform from projected geo coordinates to viewport pixels. Equivalent to OpenLayers coordinateToPixelTransform.
 * @property projectedGeoToCanvasAffineTransform - Affine Transform from projected geo coordinates to canvas pixels.
 * @property projectedGeoToClipAffineTransform - Affine Transform from projected geo coordinates to WebGL coordinates in the [-1, 1] range. Equivalent to OpenLayers projectionTransform.
 * @property viewportToClipAffineTransform - Affine Transform from viewport coordinates to WebGL coordinates in the [-1, 1] range.
 */
export class Viewport {
  geoCenter: Point
  geoRectangle: Rectangle
  geoSize: Size
  geoResolution: number
  geoRectangleBbox: Bbox

  projection: Projection

  projectedGeoCenter: Point
  projectedGeoRectangle: Rectangle
  projectedGeoSize: Size
  projectedGeoResolution: number
  projectedGeoRectangleBbox: Bbox

  rotation: number
  projectedGeoPerViewportScale: number

  viewportCenter: Point
  viewportRectangle: Rectangle
  viewportSize: Size
  viewportResolution: number
  viewportBbox: Bbox

  devicePixelRatio: number
  canvasCenter: Point
  canvasRectangle: Rectangle
  canvasSize: Size
  canvasResolution: number
  canvasBbox: Bbox

  #perspective?: ViewportOptions['perspective']
  projectedGeoPerCanvasScale: number
  projectedGeoToViewportAffineTransform: AffineTransform =
    identityAffineTransform
  projectedGeoToCanvasAffineTransform: AffineTransform = identityAffineTransform
  projectedGeoToClipAffineTransform: AffineTransform = identityAffineTransform
  viewportToClipAffineTransform: AffineTransform = identityAffineTransform

  /**
   * Creates a new Viewport
   *
   * @constructor
   * @param viewportSize - Size of the viewport in viewport pixels, as [width, height].
   * @param projectedGeoCenter - Center point of the viewport, in projected geospatial coordinates.
   * @param projectedGeoPerViewportScale - Scale of the viewport, in projection coordinates per viewport pixel.
   * @param rotation - Rotation of the viewport with respect to the projected geo coordinate system. Positive values rotate the viewport positively (i.e. counter-clockwise) w.r.t. the map in projected geospatial coordinates. This is equivalent to rotating the map negatively (i.e. clockwise) within the viewport.
   * @param devicePixelRatio - The devicePixelRatio of the viewport.
   * @param projection - The projection the projected coordinates are in .
   */
  constructor(
    viewportSize: Size,
    projectedGeoCenter: Point,
    projectedGeoPerViewportScale: number,
    partialViewportOptions?: Partial<ViewportOptions>
  ) {
    const viewportOptions = mergeOptions(
      defaultViewportOptions,
      partialViewportOptions
    )

    this.projectedGeoCenter = projectedGeoCenter
    this.projectedGeoPerViewportScale = projectedGeoPerViewportScale
    this.rotation = viewportOptions.rotation
    this.viewportSize = [
      Math.round(viewportSize[0]),
      Math.round(viewportSize[1])
    ] // Note: assure integer values for viewport size, so they can be stored in arrays
    this.devicePixelRatio = viewportOptions.devicePixelRatio

    this.projection = viewportOptions.projection

    this.#perspective = viewportOptions.perspective
    this.projectedGeoRectangle =
      this.#perspective?.projectedGeoRectangle ??
      this.#computeProjectedGeoRectangle(
        this.viewportSize,
        this.projectedGeoPerViewportScale,
        this.rotation,
        this.projectedGeoCenter
      )
    this.projectedGeoRectangleBbox = computeBbox(this.projectedGeoRectangle)
    this.projectedGeoSize = scaleSize(
      this.viewportSize,
      projectedGeoPerViewportScale
    )
    this.projectedGeoResolution = sizeToResolution(this.projectedGeoSize)

    // TODO: improve this with an interpolated back-projection, resulting in a ring
    this.geoRectangle = this.projectedGeoRectangle.map((point) => {
      return proj4(
        this.projection.definition,
        lonLatProjection.definition,
        point
      )
    }) as Rectangle
    this.geoRectangleBbox = computeBbox(this.geoRectangle)
    this.geoCenter = bboxToCenter(this.geoRectangleBbox)
    this.geoSize = bboxToSize(this.geoRectangleBbox)
    this.geoResolution = sizeToResolution(this.geoSize)

    this.viewportResolution = sizeToResolution(this.viewportSize)
    this.viewportCenter = sizeToCenter(this.viewportSize)
    this.viewportBbox = sizeToBbox(this.viewportSize)
    this.viewportRectangle = bboxToRectangle(this.viewportBbox)

    this.canvasCenter = scalePoint(this.viewportCenter, this.devicePixelRatio)
    this.canvasSize = scaleSize(this.viewportSize, this.devicePixelRatio)
    this.canvasResolution = sizeToResolution(this.canvasSize)
    this.canvasBbox = sizeToBbox(this.canvasSize)
    this.canvasRectangle = bboxToRectangle(this.canvasBbox)

    this.projectedGeoPerCanvasScale =
      this.projectedGeoPerViewportScale / this.devicePixelRatio

    this.projectedGeoToViewportAffineTransform =
      this.#composeProjectedGeoToViewportAffineTransform()
    this.projectedGeoToCanvasAffineTransform =
      this.#composeProjectedGeoToCanvasAffineTransform()
    this.projectedGeoToClipAffineTransform =
      this.#composeProjectedGeoToClipAffineTransform()
    this.viewportToClipAffineTransform =
      this.#composeViewportToClipAffineTransform()
  }

  /**
   * Static method that creates a Viewport from a size and maps.
   *
   * Optionally specify a projection, to be used both when obtaining the extent of selected warped maps in projected geospatial coordinates, as well as when create a viewport
   *
   * @param viewportSize - Size of the viewport in viewport pixels, as [width, height].
   * @param warpedMapList - A WarpedMapList.
   * @param partialExtendedViewportOptions - Optional viewport options
   * @returns A new Viewport object.
   */
  static fromSizeAndMaps<W extends WarpedMap>(
    viewportSize: Size,
    warpedMapList: WarpedMapList<W>,
    partialExtendedViewportOptions?: Partial<
      ViewportOptions & ZoomOptions & FitOptions & SelectionOptions
    >
  ): Viewport {
    const projectedGeoConvexHull = warpedMapList.getMapsConvexHull(
      mergePartialOptions(
        defaultViewportOptions,
        partialExtendedViewportOptions
      )
    )

    if (!projectedGeoConvexHull) {
      throw new Error(
        'Maps have no projected convex hull. Possibly because WarpedMapList or Array is empty.'
      )
    }

    return this.fromSizeAndProjectedGeoPolygon(
      viewportSize,
      [projectedGeoConvexHull],
      partialExtendedViewportOptions
    )
  }

  /**
   * Static method that creates a Viewport from a size and a polygon in geospatial coordinates, i.e. lon-lat `EPSG:4326`.
   *
   * @static
   * @param viewportSize - Size of the viewport in viewport pixels, as [width, height].
   * @param geoPolygon - A polygon in geospatial coordinates.
   * @param partialExtendedViewportOptions - Optional viewport options
   * @returns A new Viewport object.
   */
  static fromSizeAndGeoPolygon(
    viewportSize: Size,
    geoPolygon: Polygon,
    partialExtendedViewportOptions?: Partial<
      ViewportOptions & ZoomOptions & FitOptions
    >
  ): Viewport {
    const extendedViewportOptions = mergeOptions(
      {
        ...defaultViewportOptions,
        ...defaultZoomOptions,
        ...defaultFitOptions
      },
      partialExtendedViewportOptions
    )

    const projectedGeoPolygon = geoPolygon.map((ring) =>
      ring.map((point) =>
        proj4(extendedViewportOptions.projection.definition, point)
      )
    )

    return this.fromSizeAndProjectedGeoPolygon(
      viewportSize,
      projectedGeoPolygon,
      partialExtendedViewportOptions
    )
  }

  /**
   * Static method that creates a Viewport from a size and a polygon in projected geospatial coordinates.
   *
   * @static
   * @param viewportSize - Size of the viewport in viewport pixels, as [width, height].
   * @param projectedGeoPolygon - A polygon in projected geospatial coordinates.
   * @param partialExtendedViewportOptions - Optional viewport options
   * @returns A new Viewport object.
   */
  static fromSizeAndProjectedGeoPolygon(
    viewportSize: Size,
    projectedGeoPolygon: Polygon,
    partialExtendedViewportOptions?: Partial<
      ViewportOptions & ZoomOptions & FitOptions
    >
  ): Viewport {
    const extendedViewportOptions = mergeOptions(
      {
        ...defaultViewportOptions,
        ...defaultZoomOptions,
        ...defaultFitOptions
      },
      partialExtendedViewportOptions
    )

    const projectedGeoRing = projectedGeoPolygon[0]
    const projectedGeoRotatedRing = rotatePoints(
      projectedGeoRing,
      -extendedViewportOptions.rotation
    )
    const projectedGeoRotatedBbox = computeBbox(projectedGeoRotatedRing)
    const projectedGeoRotatedSize = bboxToSize(projectedGeoRotatedBbox)
    const projectedGeoRotatedCenter = bboxToCenter(projectedGeoRotatedBbox)
    const projectedGeoPerViewportScale = sizesToScale(
      projectedGeoRotatedSize,
      viewportSize,
      extendedViewportOptions.fit
    )

    const projectedGeoCenter = rotatePoint(
      projectedGeoRotatedCenter,
      extendedViewportOptions.rotation
    )

    return new Viewport(
      viewportSize,
      projectedGeoCenter,
      projectedGeoPerViewportScale * extendedViewportOptions.zoom,
      extendedViewportOptions
    )
  }

  /**
   * Static method that creates a Viewport from a scale and maps.
   *
   * Optionally specify a projection, to be used both when obtaining the extent of selected warped maps in projected geospatial coordinates, as well as when create a viewport
   *
   * @param projectedGeoPerViewportScale - Scale of the viewport, in projected geospatial coordinates per viewport pixel.
   * @param warpedMapList - A WarpedMapList.
   * @param partialExtendedViewportOptions - Optional viewport options.
   * @returns A new Viewport object.
   */
  static fromScaleAndMaps<W extends WarpedMap>(
    projectedGeoPerViewportScale: number,
    warpedMapList: WarpedMapList<W>,
    partialExtendedViewportOptions?: Partial<
      ViewportOptions & ZoomOptions & SelectionOptions
    >
  ): Viewport {
    const projectedGeoConvexHull = warpedMapList.getMapsConvexHull(
      mergePartialOptions(
        defaultViewportOptions,
        partialExtendedViewportOptions
      )
    )

    if (!projectedGeoConvexHull) {
      throw new Error(
        'Maps have no projected convex hull. Possibly because WarpedMapList or Array is empty.'
      )
    }

    return this.fromScaleAndProjectedGeoPolygon(
      projectedGeoPerViewportScale,
      [projectedGeoConvexHull],
      partialExtendedViewportOptions
    )
  }

  /**
   * Static method that creates a Viewport from a scale and a polygon in geospatial coordinates, i.e. lon-lat `EPSG:4326`.
   *
   * Note: the scale is still in *projected* geospatial per viewport pixel!
   *
   * @param projectedGeoPerViewportScale - Scale of the viewport, in projected geospatial coordinates per viewport pixel.
   * @param geoPolygon - A polygon in geospatial coordinates.
   * @param partialViewportOptions - Optional viewport options.
   * @returns A new Viewport object.
   */
  static fromScaleAndGeoPolygon(
    projectedGeoPerViewportScale: number,
    geoPolygon: Polygon,
    partialExtendedViewportOptions?: Partial<ViewportOptions & ZoomOptions>
  ): Viewport {
    const extendedViewportOptions = mergeOptions(
      {
        ...defaultViewportOptions,
        ...defaultZoomOptions,
        ...defaultFitOptions
      },
      partialExtendedViewportOptions
    )

    const projectedGeoPolygon = geoPolygon.map((ring) =>
      ring.map((point) =>
        proj4(extendedViewportOptions.projection.definition, point)
      )
    )

    return this.fromScaleAndProjectedGeoPolygon(
      projectedGeoPerViewportScale,
      projectedGeoPolygon,
      partialExtendedViewportOptions
    )
  }

  /**
   * Static method that creates a Viewport from a scale and a polygon in projected geospatial coordinates.
   *
   * @param projectedGeoPerViewportScale - Scale of the viewport, in projected geospatial coordinates per viewport pixel.
   * @param projectedGeoPolygon - A polygon in projected geospatial coordinates.
   * @param partialViewportOptions - Optional viewport options.
   * @returns A new Viewport object.
   */
  static fromScaleAndProjectedGeoPolygon(
    projectedGeoPerViewportScale: number,
    projectedGeoPolygon: Polygon,
    partialExtendedViewportOptions?: Partial<ViewportOptions & ZoomOptions>
  ): Viewport {
    const extendedViewportOptions = mergeOptions(
      {
        ...defaultViewportOptions,
        ...defaultZoomOptions
      },
      partialExtendedViewportOptions
    )

    const projectedGeoRing = projectedGeoPolygon[0]
    const viewportRing = scalePoints(
      rotatePoints(projectedGeoRing, -extendedViewportOptions.rotation),
      1 / projectedGeoPerViewportScale
    )
    const viewportBbox = computeBbox(viewportRing)
    const viewportSize = bboxToSize(viewportBbox)
    const viewportCenter = bboxToCenter(viewportBbox)
    const projectedGeoCenter = rotatePoint(
      scalePoint(viewportCenter, projectedGeoPerViewportScale),
      extendedViewportOptions.rotation
    )

    return new Viewport(
      viewportSize,
      projectedGeoCenter,
      projectedGeoPerViewportScale * extendedViewportOptions.zoom,
      extendedViewportOptions
    )
  }

  /**
   * Transform uploaded vertices back to projected coordinates and then to
   * the current clip space. Compose in double precision before the GPU upload.
   *
   * @param clipToProjectedGeo - Inverse affine transform used for the uploaded vertices.
   * @returns The column-major matrix for the current camera.
   */
  getRenderMatrix(clipToProjectedGeo: AffineTransform): Matrix4 {
    if (!this.#perspective) {
      return affineTransformToMatrix4(
        multiplyAffineTransform(
          this.projectedGeoToClipAffineTransform,
          clipToProjectedGeo
        )
      )
    }

    const { projectedGeoToWorld, worldToClip } = this.#perspective
    const [a, b, c, d, e, f] = multiplyAffineTransform(
      projectedGeoToWorld,
      clipToProjectedGeo
    )
    // Right-multiply the column-major camera matrix by the planar transform.
    const result: Matrix4 = [...worldToClip]
    for (let row = 0; row < 4; row++) {
      const x = worldToClip[row]
      const y = worldToClip[4 + row]
      result[row] = a * x + b * y
      result[4 + row] = c * x + d * y
      result[12 + row] = e * x + f * y + worldToClip[12 + row]
    }
    return result
  }

  getProjectedGeoBufferedRectangle(bufferFraction?: number): Rectangle {
    const viewportBufferedBbox = bufferBboxByRatio(
      this.viewportBbox,
      bufferFraction
    )
    if (this.#perspective) {
      // Grow the ground footprint, including the wide, far edge. Unprojecting
      // extra screen pixels could cross the horizon at high pitch.
      const center = this.projectedGeoCenter
      return translatePoints(
        scalePoints(
          translatePoints(this.projectedGeoRectangle, center, 'subtract'),
          bufferFraction ?? 1
        ),
        center
      )
    }
    const viewportBufferedRectangle = bboxToRectangle(viewportBufferedBbox)
    return affineTransformPoints(
      invertAffineTransform(this.projectedGeoToViewportAffineTransform),
      viewportBufferedRectangle
    )
  }

  getGeoBufferedRectangle(bufferFraction?: number): Rectangle {
    return this.getProjectedGeoBufferedRectangle(bufferFraction).map((point) =>
      proj4(this.projection.definition, lonLatProjection.definition, point)
    ) as Rectangle
  }

  #composeProjectedGeoToViewportAffineTransform(): AffineTransform {
    return composeAffineTransform(
      this.viewportCenter[0],
      this.viewportCenter[1],
      1 / this.projectedGeoPerViewportScale,
      -1 / this.projectedGeoPerViewportScale, // '-' for handedness
      -this.rotation,
      -this.projectedGeoCenter[0],
      -this.projectedGeoCenter[1]
    )
  }

  #composeProjectedGeoToCanvasAffineTransform(): AffineTransform {
    return composeAffineTransform(
      this.canvasCenter[0],
      this.canvasCenter[1],
      1 / this.projectedGeoPerCanvasScale,
      -1 / this.projectedGeoPerCanvasScale, // '-' for handedness
      -this.rotation,
      -this.projectedGeoCenter[0],
      -this.projectedGeoCenter[1]
    )
  }

  #composeProjectedGeoToClipAffineTransform(): AffineTransform {
    return composeAffineTransform(
      0,
      0,
      2 / (this.projectedGeoPerViewportScale * this.viewportSize[0]),
      2 / (this.projectedGeoPerViewportScale * this.viewportSize[1]),
      -this.rotation,
      -this.projectedGeoCenter[0],
      -this.projectedGeoCenter[1]
    )
  }

  #composeViewportToClipAffineTransform(): AffineTransform {
    return composeAffineTransform(
      0,
      0,
      2 / this.viewportSize[0],
      -2 / this.viewportSize[1], // '-' for handedness
      0,
      -this.viewportCenter[0],
      -this.viewportCenter[1]
    )
  }

  /**
   * Returns a rectangle in projected geospatial coordinates
   *
   * The rectangle is the result of a horizontal rectangle in Viewport space of size 'viewportSize',
   * scaled using projectedGeoPerViewportScale, centered,
   * rotated using 'rotation' and translated to 'projectedGeoCenter'.
   *
   * @private
   * @param viewportSize
   * @param projectedGeoPerViewportScale
   * @param rotation
   * @param projectedGeoCenter
   */
  #computeProjectedGeoRectangle(
    viewportSize: Size,
    projectedGeoPerViewportScale: number,
    rotation: number,
    projectedGeoCenter: Point
  ): Rectangle {
    const scaled = scaleSize(viewportSize, projectedGeoPerViewportScale)
    const rectangle = sizeToRectangle(scaled)
    const centered = translatePoints(
      rectangle,
      midPoint(...rectangle),
      'subtract'
    ) as Rectangle
    const rotated = rotatePoints(centered, rotation) as Rectangle
    const translated = translatePoints(rotated, projectedGeoCenter) as Rectangle

    return translated
  }
}
