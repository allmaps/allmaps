# @allmaps/render

Allmaps render module. Renders georeferenced IIIF maps specified by a Georeference Annotation.

The following renderers are implemented:

* `CanvasRenderer`: renders WarpedMaps to a HTML Canvas element with the Canvas 2D API
* `WebGL2Renderer`: renders WarpedMaps to a WebGL 2 context
* `IntArrayRenderer`: renders WarpedMaps to an IntArray

This module is mainly used in the Allmaps pipeline by the following packages:

* [Allmaps plugin for Leaflet](../leaflet/)
* [Allmaps plugin for MapLibre](../maplibre/)
* [Allmaps plugin for OpenLayers](../openlayers/)

It is also used in the [Allmaps Preview](../../worker/preview/) worker and [Allmaps Tile Server](../../worker/tileserver/) proxy server, both of which use the `WasmRenderer`, a WASM implementation of the `CanvasRenderer`.

## How it works

The render module accomplishes this task with the following classes:

* All renderers use the concept of a **`Viewport`**, describing coordinate reach that should be rendered. Create a viewport using it's constructor or the static methods in the Viewport class. The CanvasRenderer and WebGL2Renderer can deduce a viewport from the current WarpedMapList and the size of their (WebGL2-enabled) canvas.
* All renderers extend the **`BaseRenderer`** class, which implements the general actions of the (automatically throttled) `render()` calls: checking which maps are inside the current viewport, initially loading their image informations, checking which zoomlevel corresponds to the viewport, getting the IIIF tiles of that zoomlevel that are within the viewport.
  * For the `WebGL2Renderer`, a `WebGL2RenderingContext` contains the rendering context for the drawing surface of an HTML element, and a `WebGLProgram` stores the vertex and fragment shader used for rendering a map, its lines and points.
* A **`WarpedMap`** is made from every Georeferenced Map (which in term are parsed Georeference Annotations) and is added to the renderer and hence to its warpedMapList. It contains useful properties like mask, center, size ... in resource, geospatial and projected geospatial coordinates. It contains a copy of the ground control points (GCPs) and resource masks, a projected version of the GCPs, a transformation built using the latter and usable to transform points from IIIF resource coordinates to projected geospatial coordinates.
  * If `WebGL2Renderer` is used, a **`TriangulatedWarpedMap`** is created for every WarpedMap, finely triangulating the map, and a **`WebGL2WarpedMap`** is created, containing the WebGL2 information of the map (buffers etc.).
* A **`WarpedMapList`** contains the list of WarpedMaps to draw and uses an **`RTree`** for geospatial map lookup.
* A **`TileCache`** fetches and stores the image data of cached IIIF tiles.

### From Georeference Annotation to a rendered map

During a `CanvasRenderer` or `IntArrayRenderer` render call, a map undergoes the following steps from Georeference Annotation to the canvas:

* For each viewport pixel, from its viewport coordinates its projected geospatial coordinates are obtained and transformed to its corresponding resource coordinates, i.e. it's location in the IIIF image.
* We find the tile on which this point is located, and express the resource coordinates in local tile coordinates.
* We set the color of this pixel from the colors of the four tile pixels surrounding the tile point, through a bilinear interpolation.

During a `WebGL2Renderer` render call, a map undergoes the following steps from Georeference Annotation to the canvas:

* The resource mask is triangulated: the area within is divided into small triangles.
* The optimal tile zoom level for the current viewport is searched, telling us which IIIF tile [`scaleFactor`](https://iiif.io/api/image/3.0/#54-tiles) to use.
* The Viewport is transformed backwards from projected geospatial coordinates to resource coordinates of the IIIF image. The IIIF tiles covering this viewport on the resource image are fetched and cached in the TileCache.
* The area inside the resource mask is rendered in the viewport, triangle by triangle, using the cached tiles. The location of where to render each triangle is computed using the forward transformation built from the GPCs.

## Installation

This package works in browsers and in Node.js as an ESM module.

Install with pnpm:

```sh
pnpm install @allmaps/render
```

You can optionally build this package locally by running:

```sh
pnpm run build
```

The easiest way to test this package during local development is via [@allmaps/test-plugins](../../test/plugins/), since all of the plugins use the WebGL2Renderer to render a Georeference Annotation on screen.

## Usage

Here's how each of the renderers can be used directly:

### CanvasRenderer

```js
import { CanvasRenderer } from '@allmaps/render/canvas'

// Create a canvas and set your desired width and height
const canvas = document.getElementById('canvas')
canvas.width = width // Your width
canvas.height = height // Your height

// Create a renderer from your canvas
const renderer = new CanvasRenderer(canvas)

// Fetch and parse an annotation
const annotationUrl = 'https://annotations.allmaps.org/images/4af0fa9c8207b36c'
const annotation = await fetch(annotationUrl).then((response) =>
  response.json()
)

// Add the annotation to the renderer
await renderer.addGeoreferenceAnnotation(annotation)

// Render
// Note: no viewport specified, so one will be deduced. See below.
await renderer.render()
```

Notes:

* Maps with strong warping may appear to not exactly follow the specified viewport. This is due the backwards transform being explicitly used in the CanvasRenderer and IntArrayRenderer (and not in the WebGL2Renderer). For maps with strong warping, the backwards transform is currently not exact (even for polynomial transformations).

### WebGL2Renderer

```js
import { WebGL2Renderer } from '@allmaps/render/webgl2'

// Create a canvas and set your desired width and height
const canvas = document.getElementById('canvas')
canvas.width = width // Your width
canvas.height = height // Your height

// Get the webgl context of your canvas
const gl = canvas.getContext('webgl2', { premultipliedAlpha: true })

// Create a renderer from your canvas
const renderer = new WebGL2Renderer(gl)

// Fetch and parse an annotation
const annotationUrl = 'https://annotations.allmaps.org/images/4af0fa9c8207b36c'
const annotation = await fetch(annotationUrl).then((response) =>
  response.json()
)

// Add the annotation to the renderer
await renderer.addGeoreferenceAnnotation(annotation)

// Render
// Note: no viewport specified, so one will be deduced. See below.
renderer.render()
```

Notes: the WebGL2Renderer is **not fully functional yet**.

* The WebGL2Renderer works with events which are meant to trigger re-renders. This logic can currently be implemented *outside* of this library (see the plugins), and will be implemented *within* this library soon. As this will affect the API, please refrain from using this renderer as described above for now.
* The WebGL2Renderer loads images via web-workers. The bundling needs to be optimised to support using this renderer in all possible environments.

### IntArrayRenderer

```js
import { IntArrayRenderer } from '@allmaps/render/intarray'

// Create a renderer
// See the IntArrayRenderer constructor for more info
// And the Allmaps Preview application for a concrete example
const renderer =
  new IntArrayRenderer() <
  D > // A data type
  (getImageData, // A function to get the image date from an image
  getImageDataValue, // A function to get the image data value from an image
  getImageDataSize, // A function to get the image data size from an image
  options) // IntArrayRenderer options

const annotationUrl = 'https://annotations.allmaps.org/images/4af0fa9c8207b36c'
const annotation = await fetch(annotationUrl).then((response) =>
  response.json()
)

await renderer.addGeoreferenceAnnotation(annotation)

// Create your viewport (mandatory for this renderer)
const viewport = viewport // Your viewport, see below

const image = await renderer.render(viewport)
```

Notes:

* Maps with strong warping may appear to not exactly follow the specified viewport. This is due the backwards transform being explicitly used in the CanvasRenderer and IntArrayRenderer (and not in the WebGL2Renderer). For maps with strong warping, the backwards transform is currently not exact (even for polynomial transformations).

### Creating a Viewport

The `render()` call of all renderers take a Viewport as input. For the IntArrayRenderer, this argument is required. For the others, it is optional: if unspecified a viewport will be deduced from the canvas size and the warpedMapList formed by the annotations.

A viewport can be created through one of the following options:

Directly using the Viewport constructor:

```js
import { Viewport } from '@allmaps/render'

new Viewport(
  viewportSize, // Your viewport size, as [width, height]
  projectedGeoCenter, // Your center, in geo coordinates
  projectedGeoPerViewportScale, // Your geo-per-viewport scale
  {
    rotation, // Your rotation
    devicePixelRatio, // Your device pixel ratio, e.g. window.devicePixelRatio or just 1
    projection // Your projection (of the above projected geospatial coordinates), as compatible with Proj4js
  }
)
```

Using one of the following static methods:

* `Viewport.fromSizeAndMaps()`
* `Viewport.fromSizeAndGeoPolygon()`
* `Viewport.fromSizeAndProjectedGeoPolygon()`
* `Viewport.fromScaleAndMaps()`
* `Viewport.fromScaleAndGeoPolygon()`
* `Viewport.fromScaleAndProjectedGeoPolygon()`

For example, to derive a Viewport from a size and maps:

```js
const viewport = Viewport.fromSizeAndMaps(
  viewportSize, // Your viewport size, as [width, height]
  warpedMapList, // Your WarpedMapList, e.g. `renderer.warpedMapList`
  partialExtendedViewportOptions // Your extended viewport options, including viewport options (rotation, devicePixelRatio and projection (used both to retrieve the extent of the maps and for the viewport itself)), a zoom; a fit; and WarpedMapList selection options like mapIds or `onlyVisible`
)
```

Or, to derive a Viewport from a scale and maps:

```js
const viewport = Viewport.fromScaleAndMaps(
  projectedGeoPerViewportScale, // Your scale
  warpedMapList, // Your WarpedMapList, e.g. `renderer.warpedMapList`
  partialExtendedViewportOptions // Your extended viewport options, including viewport options (rotation, devicePixelRatio and projection (used both to retrieve the extent of the maps and for the viewport itself)), a zoom; and WarpedMapList selection options like mapIds or `onlyVisible`
)

// In this case, resize your canvas to the computed viewport
// before rendering, to encompass the entire image.
canvas.width = viewport.canvasSize[0]
canvas.height = viewport.canvasSize[1]
canvas.style.width = viewport.viewportSize[0] + 'px'
canvas.style.height = viewport.viewportSize[1] + 'px'
context.scale(viewport.devicePixelRatio, viewport.devicePixelRatio)
```

For usage examples in webmapping libraries, see the source code of the Allmaps plugins for [Leaflet](../leaflet/),
[MapLibre](../maplibre/) and [OpenLayers](../openlayers/).

## Naming conventions

In this package the following naming conventions are used:

* `viewport...` indicates properties described in viewport coordinates (i.e. with pixel size as perceived by the user)
* `canvas...` indicates properties described in canvas coordinates, so viewport device pixel ratio (i.e. with effective pixel size in memory)
* `resource...` indicates properties described in resource coordinates (i.e. IIIF tile coordinates of zoomlevel 1)
* `geo...` indicates properties described in geospatial coordinates (always 'WGS84' projection `{ description: 'EPSG:4326' }` i.e. `[lon, lat]`)
* `projectedGeo...` indicates properties described in projected geospatial coordinates (following a CRS, by default 'EPSG:3857' WebMercator)
* `tile...` indicates properties described IIIF tile coordinates

## License

MIT

## API

### `AnimationOptions`

###### Fields

* `animate` (`boolean`)
* `animatedOptions?` (`Array<
    | keyof SpecificTriangulatedWarpedMapOptions
    | keyof SpecificWebGL2WarpedMapOptions
    | keyof WarpedMapOptions >`)
* `duration` (`number`)

### `BaseRenderOptions`

###### Type

```ts
SpecificBaseRenderOptions<W> & Partial<WarpedMapListOptions<W>>
```

### `BatchFailureMode`

###### Type

```ts
'best-effort' | 'fail-fast'
```

### `BatchMapError`

###### Fields

* `error` (`Error`)
* `index` (`number`)
* `mapId?` (`string`)
* `ok` (`false`)

### `BatchMapResult`

###### Type

```ts
BatchMapError | BatchMapSuccess
```

### `BatchMapSuccess`

###### Fields

* `index` (`number`)
* `mapId` (`string`)
* `ok` (`true`)

### `BatchOptions`

###### Fields

* `failureMode` (`'best-effort' | 'fail-fast'`)

### `CanvasRenderOptions`

###### Type

```ts
SpecificBaseRenderOptions<WarpedMap> &
  Partial<WarpedMapListOptions<WarpedMap>>
```

### `GetWarpedMapOptions`

###### Type

```ts
W extends WebGL2WarpedMap
  ? WebGL2WarpedMapOptions
  : W extends TriangulatedWarpedMap
    ? TriangulatedWarpedMapOptions
    : W extends WarpedMap
      ? WarpedMapOptions
      : never
```

### `IntArrayRenderOptions`

###### Type

```ts
SpecificBaseRenderOptions<WarpedMap> &
  Partial<WarpedMapListOptions<WarpedMap>>
```

### `MaskOptions`

###### Fields

* `applyAffineTransform` (`boolean`)
* `applyMask` (`boolean`)

### `ProjectionOptions`

###### Fields

* `projection` (`{id?: string; name?: string; definition: ProjectionDefinition}`)

### `SelectionOptions`

###### Type

```ts
MaskOptions & {
  onlyVisible?: boolean
  mapIds?: Iterable<string>
  geoPoint?: Point
  geoBbox?: Bbox
  projectedGeoPoint?: Point
  projectedGeoBbox?: Bbox
  sorted: boolean
}
```

### `SpecificBaseRenderOptions`

###### Fields

* `anticipateInteraction` (`boolean`)
* `log2ScaleFactorCorrection` (`number`)
* `maxTotalOverviewResolutionRatio` (`number`)
* `overviewPruneViewportBufferRatio` (`number`)
* `overviewRequestViewportBufferRatio` (`number`)
* `pruneViewportBufferRatio` (`number`)
* `requestViewportBufferRatio` (`number`)
* `scaleFactorCorrection` (`number`)
* `spritesMaxHigherLog2ScaleFactorDiff` (`number`)
* `spritesMaxLowerLog2ScaleFactorDiff` (`number`)
* `warpedMapList?` (`WarpedMapList<W>`)

### `SpecificTriangulatedWarpedMapOptions`

###### Fields

* `distortionMeasures` (`Array<DistortionMeasure>`)
* `resourceResolution?` (`number`)

### `SpecificWarpedMapListOptions`

###### Fields

* `animatedOptions` (`Array<
    | keyof SpecificTriangulatedWarpedMapOptions
    | keyof SpecificWebGL2WarpedMapOptions
    | keyof WarpedMapOptions >`)
* `batchFailureMode` (`'best-effort' | 'fail-fast'`)
* `createRTree` (`boolean`)
* `projection` (`{id?: string; name?: string; definition: ProjectionDefinition}`)
* `rtreeUpdatedOptions` (`Array<
    | keyof SpecificTriangulatedWarpedMapOptions
    | keyof SpecificWebGL2WarpedMapOptions
    | keyof WarpedMapOptions >`)
* `warpedMapFactory` (`(
    mapId: string,
    georeferencedMap: GeoreferencedMap,
    listOptions?: Partial<WarpedMapListOptions<W>> | undefined,
    mapOptions?: Partial<GetWarpedMapOptions<W>> | undefined
  ) => W`)

### `Sprite`

###### Fields

* `height` (`number`)
* `imageId` (`string`)
* `scaleFactor` (`number`)
* `spriteTileScale?` (`number`)
* `width` (`number`)
* `x` (`number`)
* `y` (`number`)

### `SpritesInfo`

###### Fields

* `imageSize` (`[number, number]`)
* `imageUrl` (`string`)
* `sprites` (`Array<Sprite>`)

### `TransformationOptions`

###### Fields

* `options?` (`unknown`)
* `type` (`  | 'helmert'
    | 'linear'
    | 'polynomial'
    | 'polynomial1'
    | 'polynomial2'
    | 'polynomial3'
    | 'projective'
    | 'straight'
    | 'thinPlateSpline'`)

### `new TriangulatedWarpedMap(mapId, georeferencedMap, listOptions, mapOptions)`

Creates an instance of a TriangulatedWarpedMap.

###### Parameters

* `mapId` (`string`)
  * ID of the map
* `georeferencedMap` (`{ '@context'?: "https://schemas.allmaps.org/map/2/context.json" | undefined; type: "GeoreferencedMap"; id?: string | undefined; created?: string | undefined; modified?: string | undefined; ... 5 more ...; _allmaps?: unknown; }`)
  * Georeferenced map used to construct the WarpedMap
* `listOptions?` (`Partial<WarpedMapListOptions<TriangulatedWarpedMap>> | undefined`)
* `mapOptions?` (`Partial<WarpedMapOptions> | undefined`)

###### Returns

`TriangulatedWarpedMap`.

###### Extends

* `WarpedMap`

### `TriangulatedWarpedMap#clearProjectedTransformerCaches()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `TriangulatedWarpedMap#clearProjectedTriangulationCaches()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `TriangulatedWarpedMap#clearResourceTriangulationCaches()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `TriangulatedWarpedMap#defaultOptions`

###### Type

```ts
SpecificTriangulatedWarpedMapOptions & WarpedMapOptions
```

### `TriangulatedWarpedMap#destroy()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `TriangulatedWarpedMap#georeferencedMapOptions`

###### Type

```ts
{ fetchFn?: FetchFn | undefined; gcps?: Array<Gcp> | undefined; resourceMask?: Ring | undefined; transformationType?: TransformationType | undefined; ... 10 more ...; distortionMeasures?: Array<DistortionMeasure> | undefined; }
```

### `TriangulatedWarpedMap#listOptions`

###### Type

```ts
{ fetchFn?: FetchFn | undefined; gcps?: Array<Gcp> | undefined; resourceMask?: Ring | undefined; transformationType?: TransformationType | undefined; ... 10 more ...; distortionMeasures?: Array<DistortionMeasure> | undefined; }
```

### `TriangulatedWarpedMap#mapOptions`

###### Type

```ts
{ fetchFn?: FetchFn | undefined; gcps?: Array<Gcp> | undefined; resourceMask?: Ring | undefined; transformationType?: TransformationType | undefined; ... 10 more ...; distortionMeasures?: Array<DistortionMeasure> | undefined; }
```

### `TriangulatedWarpedMap#mixPreviousAndNew(t)`

Mix previous transform properties with new ones (when changing an ongoing animation).

###### Parameters

* `t` (`number`)
  * animation progress

###### Returns

`void`.

### `TriangulatedWarpedMap#options`

###### Type

```ts
SpecificTriangulatedWarpedMapOptions & WarpedMapOptions
```

### `TriangulatedWarpedMap#previousResourceResolution`

###### Type

```ts
number | undefined
```

### `TriangulatedWarpedMap#previousTrianglePointsDistortion`

###### Type

```ts
Array<never>
```

### `TriangulatedWarpedMap#previousTrianglePointsInside`

###### Type

```ts
Array<never>
```

### `TriangulatedWarpedMap#projectedGcpPreviousTriangulation?`

###### Type

```ts
{
  resourceResolution: number | undefined
  gcpUniquePoints: GcpAndDistortions[]
  uniquePointIndices: number[]
  uniquePointIndexInterpolatedPolygon: TypedPolygon<number>
  uniquePointIndexInterpolatedSteinerPolygons: TypedPolygon<number>[]
  insideSteinerPolygonsTriangles: boolean[]
}
```

### `TriangulatedWarpedMap#projectedGcpTriangulation?`

###### Type

```ts
{
  resourceResolution: number | undefined
  gcpUniquePoints: GcpAndDistortions[]
  uniquePointIndices: number[]
  uniquePointIndexInterpolatedPolygon: TypedPolygon<number>
  uniquePointIndexInterpolatedSteinerPolygons: TypedPolygon<number>[]
  insideSteinerPolygonsTriangles: boolean[]
}
```

### `TriangulatedWarpedMap#projectedGcpTriangulationCache`

###### Type

```ts
Map<
  number,
  Map<
    string,
    Map<TransformationType, Map<string, Map<string, GcpTriangulation>>>
  >
>
```

### `TriangulatedWarpedMap#projectedGeoPreviousTrianglePoints`

###### Type

```ts
Array<never>
```

### `TriangulatedWarpedMap#projectedGeoPreviousTriangulationAppliedMask`

###### Type

```ts
Array<never>
```

### `TriangulatedWarpedMap#projectedGeoPreviousTriangulationFullMask`

###### Type

```ts
Array<never>
```

### `TriangulatedWarpedMap#projectedGeoPreviousTriangulationMask`

###### Type

```ts
Array<never>
```

### `TriangulatedWarpedMap#projectedGeoTrianglePoints`

###### Type

```ts
Array<never>
```

### `TriangulatedWarpedMap#projectedGeoTriangulationAppliedMask`

###### Type

```ts
Array<never>
```

### `TriangulatedWarpedMap#projectedGeoTriangulationFullMask`

###### Type

```ts
Array<never>
```

### `TriangulatedWarpedMap#projectedGeoTriangulationMask`

###### Type

```ts
Array<never>
```

### `TriangulatedWarpedMap#resetPrevious()`

Reset previous transform properties to new ones (when completing an animation).

###### Parameters

There are no parameters.

###### Returns

`void`.

### `TriangulatedWarpedMap#resourceResolution`

###### Type

```ts
number | undefined
```

### `TriangulatedWarpedMap#resourceTrianglePoints`

###### Type

```ts
Array<never>
```

### `TriangulatedWarpedMap#resourceTriangulationCache`

###### Type

```ts
Map<number, Map<string, TriangulationToUnique>>
```

### `TriangulatedWarpedMap#setDefaultOptions()`

Set the defaultOptions

###### Parameters

There are no parameters.

###### Returns

`void`.

### `TriangulatedWarpedMap#setDistortionMeasure(distortionMeasure)`

Set the distortionMeasure

###### Parameters

* `distortionMeasure?` (`DistortionMeasure | undefined`)
  * the disortion measure

###### Returns

`void`.

### `TriangulatedWarpedMap#setGcps(gcps)`

Update the ground control points loaded from a georeferenced map to new ground control points.

###### Parameters

* `gcps` (`Array<Gcp>`)
  * the new ground control points

###### Returns

`void`.

### `TriangulatedWarpedMap#setListOptions(listOptions, animationOptions)`

Set the list options

###### Parameters

* `listOptions?` (`Partial<TriangulatedWarpedMapOptions> | undefined`)
  * list options
* `animationOptions?` (`Partial<AnimationOptions> | undefined`)
  * Animation options

###### Returns

`object`.

### `TriangulatedWarpedMap#setMapAndListOptions(mapOptions, listOptions, animationOptions)`

Set the map-specific options, and the list options

###### Parameters

* `mapOptions?` (`Partial<TriangulatedWarpedMapOptions> | undefined`)
  * Map-specific options
* `listOptions?` (`Partial<TriangulatedWarpedMapOptions> | undefined`)
  * list options
* `animationOptions?` (`Partial<AnimationOptions & AnimationInternalOptions> | undefined`)
  * Animation options

###### Returns

`object`.

### `TriangulatedWarpedMap#setMapOptions(mapOptions, animationOptions)`

Set the map-specific options

###### Parameters

* `mapOptions?` (`Partial<TriangulatedWarpedMapOptions> | undefined`)
  * Map-specific options
* `animationOptions?` (`Partial<AnimationOptions & AnimationInternalOptions> | undefined`)
  * Animation options

###### Returns

`object`.

### `TriangulatedWarpedMap#setProjection(projection)`

Set the projection

###### Parameters

* `projection` (`{id?: string; name?: string; definition: ProjectionDefinition}`)
  * the projection

###### Returns

`void`.

### `TriangulatedWarpedMap#setResourceMask()`

Update the resource mask loaded from a georeferenced map to a new mask.

###### Parameters

There are no parameters.

###### Returns

`void`.

### `TriangulatedWarpedMap#trianglePointsDistortion`

###### Type

```ts
Array<never>
```

### `TriangulatedWarpedMap#trianglePointsInside`

###### Type

```ts
Array<never>
```

### `TriangulatedWarpedMap#triangulateErrorCount`

###### Type

```ts
0
```

### `TriangulatedWarpedMap#updateProjectedTransformerProperties()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `TriangulatedWarpedMap#updateTrianglePoints()`

Derive the (previous and new) resource and projectedGeo points from their corresponding triangulations.

Also derive the (previous and new) triangulation-refined resource and projectedGeo mask

###### Parameters

There are no parameters.

###### Returns

`void`.

### `TriangulatedWarpedMap#updateTrianglePointsDistortion()`

Derive the (previous and new) distortions from their corresponding triangulations.

###### Parameters

There are no parameters.

###### Returns

`void`.

### `TriangulatedWarpedMap#updateTriangulation()`

Update the (previous and new) triangulation of the resourceMask. Use cache if available.

###### Parameters

There are no parameters.

###### Returns

`void`.

### `TriangulatedWarpedMap.getDefaultOptions()`

Get default options

###### Parameters

There are no parameters.

###### Returns

`SpecificTriangulatedWarpedMapOptions & WarpedMapOptions`.

### `TriangulatedWarpedMap.getDefaultWithoutGeoreferencedMapOptions()`

Get default options without the options overwritten by the georeferenced map

###### Parameters

There are no parameters.

###### Returns

`{ fetchFn?: FetchFn | undefined; projection: Projection; visible: boolean; anticipateVisibility: boolean; overviewTilesSelection: "highest" | "lowest"; overviewTilesMaxResolution: number | undefined; ... 4 more ...; distortionMeasures: DistortionMeasure[]; }`.

### `TriangulatedWarpedMapOptions`

###### Type

```ts
SpecificTriangulatedWarpedMapOptions & WarpedMapOptions
```

### `TriangulatedWarpedMapWithoutGeoreferencedMapOptions`

###### Type

```ts
{ fetchFn?: FetchFn | undefined; projection: Projection; visible: boolean; anticipateVisibility: boolean; overviewTilesSelection: "highest" | "lowest"; overviewTilesMaxResolution: number | undefined; ... 4 more ...; distortionMeasures: DistortionMeasure[]; }
```

### `new Viewport(viewportSize, projectedGeoCenter, projectedGeoPerViewportScale, partialViewportOptions)`

Creates a new Viewport

###### Parameters

* `viewportSize` (`[number, number]`)
  * Size of the viewport in viewport pixels, as \[width, height].
* `projectedGeoCenter` (`[number, number]`)
  * Center point of the viewport, in projected geospatial coordinates.
* `projectedGeoPerViewportScale` (`number`)
  * Scale of the viewport, in projection coordinates per viewport pixel.
* `partialViewportOptions?` (`Partial<ViewportOptions> | undefined`)

###### Returns

`Viewport`.

### `Viewport#canvasBbox`

###### Type

```ts
[number, number, number, number]
```

### `Viewport#canvasCenter`

###### Type

```ts
[number, number]
```

### `Viewport#canvasRectangle`

###### Type

```ts
[Point, Point, Point, Point]
```

### `Viewport#canvasResolution`

###### Type

```ts
number
```

### `Viewport#canvasSize`

###### Type

```ts
[number, number]
```

### `Viewport#devicePixelRatio`

###### Type

```ts
number
```

### `Viewport#geoCenter`

###### Type

```ts
[number, number]
```

### `Viewport#geoRectangle`

###### Type

```ts
[Point, Point, Point, Point]
```

### `Viewport#geoRectangleBbox`

###### Type

```ts
[number, number, number, number]
```

### `Viewport#geoResolution`

###### Type

```ts
number
```

### `Viewport#geoSize`

###### Type

```ts
[number, number]
```

### `Viewport#getGeoBufferedRectangle(bufferFraction)`

###### Parameters

* `bufferFraction?` (`number | undefined`)

###### Returns

`[Point, Point, Point, Point]`.

### `Viewport#getProjectedGeoBufferedRectangle(bufferFraction)`

###### Parameters

* `bufferFraction?` (`number | undefined`)

###### Returns

`[Point, Point, Point, Point]`.

### `Viewport#getRenderMatrix(clipToProjectedGeo)`

Transform uploaded vertices back to projected coordinates and then to
the current clip space. Compose in double precision before the GPU upload.

###### Parameters

* `clipToProjectedGeo` (`[number, number, number, number, number, number]`)
  * Inverse affine transform used for the uploaded vertices.

###### Returns

The column-major matrix for the current camera (`[
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number
]`).

### `Viewport#projectedGeoCenter`

###### Type

```ts
[number, number]
```

### `Viewport#projectedGeoPerCanvasScale`

###### Type

```ts
number
```

### `Viewport#projectedGeoPerViewportScale`

###### Type

```ts
number
```

### `Viewport#projectedGeoRectangle`

###### Type

```ts
[Point, Point, Point, Point]
```

### `Viewport#projectedGeoRectangleBbox`

###### Type

```ts
[number, number, number, number]
```

### `Viewport#projectedGeoResolution`

###### Type

```ts
number
```

### `Viewport#projectedGeoSize`

###### Type

```ts
[number, number]
```

### `Viewport#projectedGeoToCanvasAffineTransform`

###### Type

```ts
identityAffineTransform
```

### `Viewport#projectedGeoToClipAffineTransform`

###### Type

```ts
identityAffineTransform
```

### `Viewport#projectedGeoToViewportAffineTransform`

###### Type

```ts
identityAffineTransform
```

### `Viewport#projection`

###### Type

```ts
{id?: string; name?: string; definition: ProjectionDefinition}
```

### `Viewport#rotation`

###### Type

```ts
number
```

### `Viewport#viewportBbox`

###### Type

```ts
[number, number, number, number]
```

### `Viewport#viewportCenter`

###### Type

```ts
[number, number]
```

### `Viewport#viewportRectangle`

###### Type

```ts
[Point, Point, Point, Point]
```

### `Viewport#viewportResolution`

###### Type

```ts
number
```

### `Viewport#viewportSize`

###### Type

```ts
[number, number]
```

### `Viewport#viewportToClipAffineTransform`

###### Type

```ts
identityAffineTransform
```

### `Viewport.fromScaleAndGeoPolygon(projectedGeoPerViewportScale, geoPolygon, partialExtendedViewportOptions)`

Static method that creates a Viewport from a scale and a polygon in geospatial coordinates, i.e. lon-lat `EPSG:4326`.

Note: the scale is still in *projected* geospatial per viewport pixel!

###### Parameters

* `projectedGeoPerViewportScale` (`number`)
  * Scale of the viewport, in projected geospatial coordinates per viewport pixel.
* `geoPolygon` (`Array<Array<Point>>`)
  * A polygon in geospatial coordinates.
* `partialExtendedViewportOptions?` (`  | Partial<
        {
          rotation: number
          devicePixelRatio: number
          perspective?: {
            projectedGeoRectangle: Rectangle
            projectedGeoToWorld: AffineTransform
            worldToClip: Matrix4
          }
        } & ProjectionOptions &
          ZoomOptions     >
    | undefined`)

###### Returns

A new Viewport object (`Viewport`).

### `Viewport.fromScaleAndMaps(projectedGeoPerViewportScale, warpedMapList, partialExtendedViewportOptions)`

Static method that creates a Viewport from a scale and maps.

Optionally specify a projection, to be used both when obtaining the extent of selected warped maps in projected geospatial coordinates, as well as when create a viewport

###### Parameters

* `projectedGeoPerViewportScale` (`number`)
  * Scale of the viewport, in projected geospatial coordinates per viewport pixel.
* `warpedMapList` (`WarpedMapList<W>`)
  * A WarpedMapList.
* `partialExtendedViewportOptions?` (`Partial<{ rotation: number; devicePixelRatio: number; perspective?: { projectedGeoRectangle: Rectangle; projectedGeoToWorld: AffineTransform; worldToClip: Matrix4; }; } & ProjectionOptions & ZoomOptions & MaskOptions & { ...; }> | undefined`)
  * Optional viewport options.

###### Returns

A new Viewport object (`Viewport`).

### `Viewport.fromScaleAndProjectedGeoPolygon(projectedGeoPerViewportScale, projectedGeoPolygon, partialExtendedViewportOptions)`

Static method that creates a Viewport from a scale and a polygon in projected geospatial coordinates.

###### Parameters

* `projectedGeoPerViewportScale` (`number`)
  * Scale of the viewport, in projected geospatial coordinates per viewport pixel.
* `projectedGeoPolygon` (`Array<Array<Point>>`)
  * A polygon in projected geospatial coordinates.
* `partialExtendedViewportOptions?` (`  | Partial<
        {
          rotation: number
          devicePixelRatio: number
          perspective?: {
            projectedGeoRectangle: Rectangle
            projectedGeoToWorld: AffineTransform
            worldToClip: Matrix4
          }
        } & ProjectionOptions &
          ZoomOptions     >
    | undefined`)

###### Returns

A new Viewport object (`Viewport`).

### `Viewport.fromSizeAndGeoPolygon(viewportSize, geoPolygon, partialExtendedViewportOptions)`

Static method that creates a Viewport from a size and a polygon in geospatial coordinates, i.e. lon-lat `EPSG:4326`.

###### Parameters

* `viewportSize` (`[number, number]`)
  * Size of the viewport in viewport pixels, as \[width, height].
* `geoPolygon` (`Array<Array<Point>>`)
  * A polygon in geospatial coordinates.
* `partialExtendedViewportOptions?` (`  | Partial<
        {
          rotation: number
          devicePixelRatio: number
          perspective?: {
            projectedGeoRectangle: Rectangle
            projectedGeoToWorld: AffineTransform
            worldToClip: Matrix4
          }
        } & ProjectionOptions &
          ZoomOptions &
          FitOptions     >
    | undefined`)
  * Optional viewport options

###### Returns

A new Viewport object (`Viewport`).

### `Viewport.fromSizeAndMaps(viewportSize, warpedMapList, partialExtendedViewportOptions)`

Static method that creates a Viewport from a size and maps.

Optionally specify a projection, to be used both when obtaining the extent of selected warped maps in projected geospatial coordinates, as well as when create a viewport

###### Parameters

* `viewportSize` (`[number, number]`)
  * Size of the viewport in viewport pixels, as \[width, height].
* `warpedMapList` (`WarpedMapList<W>`)
  * A WarpedMapList.
* `partialExtendedViewportOptions?` (`Partial<{ rotation: number; devicePixelRatio: number; perspective?: { projectedGeoRectangle: Rectangle; projectedGeoToWorld: AffineTransform; worldToClip: Matrix4; }; } & ... 4 more ... & { ...; }> | undefined`)
  * Optional viewport options

###### Returns

A new Viewport object (`Viewport`).

### `Viewport.fromSizeAndProjectedGeoPolygon(viewportSize, projectedGeoPolygon, partialExtendedViewportOptions)`

Static method that creates a Viewport from a size and a polygon in projected geospatial coordinates.

###### Parameters

* `viewportSize` (`[number, number]`)
  * Size of the viewport in viewport pixels, as \[width, height].
* `projectedGeoPolygon` (`Array<Array<Point>>`)
  * A polygon in projected geospatial coordinates.
* `partialExtendedViewportOptions?` (`  | Partial<
        {
          rotation: number
          devicePixelRatio: number
          perspective?: {
            projectedGeoRectangle: Rectangle
            projectedGeoToWorld: AffineTransform
            worldToClip: Matrix4
          }
        } & ProjectionOptions &
          ZoomOptions &
          FitOptions     >
    | undefined`)
  * Optional viewport options

###### Returns

A new Viewport object (`Viewport`).

### `new WarpedMap(mapId, georeferencedMap, listOptions, mapOptions)`

Creates an instance of WarpedMap.

###### Parameters

* `mapId` (`string`)
  * ID of the map
* `georeferencedMap` (`{ '@context'?: "https://schemas.allmaps.org/map/2/context.json" | undefined; type: "GeoreferencedMap"; id?: string | undefined; created?: string | undefined; modified?: string | undefined; ... 5 more ...; _allmaps?: unknown; }`)
  * Georeferenced map used to construct the WarpedMap
* `listOptions` (`Partial<WarpedMapListOptions<WarpedMap>> | undefined`)
* `mapOptions` (`Partial<WarpedMapOptions> | undefined`)

###### Returns

`WarpedMap`.

###### Extends

* `EventTarget`

### `WarpedMap#abortController?`

###### Type

```ts
AbortController
```

### `WarpedMap#applyMask`

###### Type

```ts
boolean
```

### `WarpedMap#applyMaskOpacity`

###### Type

```ts
number
```

### `WarpedMap#applyOptions(animationOptions)`

###### Parameters

* `animationOptions?` (`Partial<AnimationOptions & AnimationInternalOptions> | undefined`)

###### Returns

`object`.

### `WarpedMap#clearProjectedTransformerCaches()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#defaultOptions`

###### Type

```ts
{ fetchFn?: FetchFn; gcps: Gcp[]; resourceMask: Ring; transformationType: TransformationType; internalProjection: Projection; projection: Projection; visible: boolean; ... 5 more ...; projectedGeoAffineTransform: AffineTransform; }
```

### `WarpedMap#destroy()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#distortionMeasure?`

###### Type

```ts
'airyKavr' | 'log2sigma' | 'signDetJ' | 'thetaa' | 'twoOmega'
```

### `WarpedMap#fetchableTilesForViewport`

###### Type

```ts
Array<never>
```

### `WarpedMap#fetchingImageInfo`

###### Type

```ts
boolean
```

### `WarpedMap#gcps`

###### Type

```ts
Array<Gcp>
```

### `WarpedMap#geoAppliedMask`

###### Type

```ts
Array<Point>
```

### `WarpedMap#geoAppliedMaskBbox`

###### Type

```ts
[number, number, number, number]
```

### `WarpedMap#geoAppliedMaskRectangle`

###### Type

```ts
[Point, Point, Point, Point]
```

### `WarpedMap#geoFullMask`

###### Type

```ts
Array<Point>
```

### `WarpedMap#geoFullMaskBbox`

###### Type

```ts
[number, number, number, number]
```

### `WarpedMap#geoFullMaskRectangle`

###### Type

```ts
[Point, Point, Point, Point]
```

### `WarpedMap#geoMask`

###### Type

```ts
Array<Point>
```

### `WarpedMap#geoMaskBbox`

###### Type

```ts
[number, number, number, number]
```

### `WarpedMap#geoMaskRectangle`

###### Type

```ts
[Point, Point, Point, Point]
```

### `WarpedMap#geoPoints`

###### Type

```ts
Array<Point>
```

### `WarpedMap#georeferencedMap`

###### Type

```ts
{ '@context'?: "https://schemas.allmaps.org/map/2/context.json" | undefined; type: "GeoreferencedMap"; id?: string | undefined; created?: string | undefined; modified?: string | undefined; ... 5 more ...; _allmaps?: unknown; }
```

### `WarpedMap#georeferencedMapOptions`

###### Type

```ts
{ fetchFn?: FetchFn | undefined; gcps?: Array<Gcp> | undefined; resourceMask?: Ring | undefined; transformationType?: TransformationType | undefined; ... 8 more ...; projectedGeoAffineTransform?: AffineTransform | undefined; }
```

### `WarpedMap#getDefaultAndGeoreferencedMapOptions()`

Get default and georeferenced map options

###### Parameters

There are no parameters.

###### Returns

`{ fetchFn?: FetchFn; gcps: Gcp[]; resourceMask: Ring; transformationType: TransformationType; internalProjection: Projection; projection: Projection; visible: boolean; ... 5 more ...; projectedGeoAffineTransform: AffineTransform; }`.

### `WarpedMap#getGeoMask(options)`

Get the geo applied mask, mask or full mask, based on an input option.

###### Parameters

* `options?` (`Partial<MaskOptions> | undefined`)

###### Returns

`Array<Point>`.

### `WarpedMap#getProjectedGeoMask(options)`

Get the projected geo applied mask, mask or full mask, based on an input option.

###### Parameters

* `options?` (`Partial<MaskOptions> | undefined`)

###### Returns

`Array<Point>`.

### `WarpedMap#getProjectedTransformer(transformationType, partialProjectedGcpTransformerOptions)`

Get a projected transformer of the given transformation type.

Uses cashed projected transformers by transformation type,
and only computes a new projected transformer if none found.

Returns a projected transformer in the current projection,
even if the cached transformer was computed in a different projection.

Default settings apply for the options.

###### Parameters

* `transformationType?` (`TransformationType | undefined`)
* `partialProjectedGcpTransformerOptions?` (`Partial<ProjectedGcpTransformerOptions> | undefined`)

###### Returns

A projected transformer (`ProjectedGcpTransformer`).

### `WarpedMap#getReferenceScale()`

Get the reference scaling from the forward transformation of the projected Helmert transformer

###### Parameters

There are no parameters.

###### Returns

`number`.

### `WarpedMap#getResourceFullMask()`

###### Parameters

There are no parameters.

###### Returns

`[Point, Point, Point, Point]`.

### `WarpedMap#getResourceMask(options)`

Get the resource applied mask, mask or full mask, based on an input option.

###### Parameters

* `options?` (`Partial<MaskOptions> | undefined`)

###### Returns

`Array<Point>`.

### `WarpedMap#getResourceToCanvasScale(viewport)`

Get scale of the warped map, in resource pixels per canvas pixels.

###### Parameters

* `viewport` (`Viewport`)
  * the current viewport

###### Returns

`number`.

### `WarpedMap#getResourceToViewportScale(viewport)`

Get scale of the warped map, in resource pixels per viewport pixels.

###### Parameters

* `viewport` (`Viewport`)
  * the current viewport

###### Returns

`number`.

### `WarpedMap#hasImage()`

Check if this instance has parsed image

###### Parameters

There are no parameters.

###### Returns

`boolean`.

### `WarpedMap#image?`

###### Type

```ts
Image
```

### `WarpedMap#imageInfoError?`

###### Type

```ts
Error
```

### `WarpedMap#internalProjection`

###### Type

```ts
{id?: string; name?: string; definition: ProjectionDefinition}
```

### `WarpedMap#listOptions`

###### Type

```ts
{ fetchFn?: FetchFn | undefined; gcps?: Array<Gcp> | undefined; resourceMask?: Ring | undefined; transformationType?: TransformationType | undefined; ... 65 more ...; batchFailureMode?: BatchFailureMode | undefined; }
```

### `WarpedMap#loadImage(imagesById)`

Load the parsed image from cache, or fetch and parse the image info to create it

###### Parameters

* `imagesById?` (`Map<string, Image> | undefined`)

###### Returns

`Promise<void>`.

### `WarpedMap#mapId`

###### Type

```ts
string
```

### `WarpedMap#mapOptions`

###### Type

```ts
{ fetchFn?: FetchFn | undefined; gcps?: Array<Gcp> | undefined; resourceMask?: Ring | undefined; transformationType?: TransformationType | undefined; ... 8 more ...; projectedGeoAffineTransform?: AffineTransform | undefined; }
```

### `WarpedMap#mixPreviousAndNew(t)`

Mix previous transform properties with new ones (when changing an ongoing animation).

###### Parameters

* `t` (`number`)
  * animation progress

###### Returns

`void`.

### `WarpedMap#mixed`

###### Type

```ts
false
```

### `WarpedMap#options`

###### Type

```ts
{ fetchFn?: FetchFn; gcps: Gcp[]; resourceMask: Ring; transformationType: TransformationType; internalProjection: Projection; projection: Projection; visible: boolean; ... 5 more ...; projectedGeoAffineTransform: AffineTransform; }
```

### `WarpedMap#overviewFetchableTilesForViewport`

###### Type

```ts
Array<never>
```

### `WarpedMap#overviewTileZoomLevelForViewport?`

###### Type

```ts
{
  scaleFactor: number
  width: number
  height: number
  originalWidth: number
  originalHeight: number
  columns: number
  rows: number
}
```

### `WarpedMap#previousApplyMask`

###### Type

```ts
boolean
```

### `WarpedMap#previousApplyMaskOpacity`

###### Type

```ts
number
```

### `WarpedMap#previousDistortionMeasure?`

###### Type

```ts
'airyKavr' | 'log2sigma' | 'signDetJ' | 'thetaa' | 'twoOmega'
```

### `WarpedMap#previousInternalProjection`

###### Type

```ts
{id?: string; name?: string; definition: ProjectionDefinition}
```

### `WarpedMap#previousTransformationType`

###### Type

```ts
  | 'helmert'
  | 'linear'
  | 'polynomial'
  | 'polynomial1'
  | 'polynomial2'
  | 'polynomial3'
  | 'projective'
  | 'straight'
  | 'thinPlateSpline'
```

### `WarpedMap#previousVisibilityOpacity`

###### Type

```ts
number
```

### `WarpedMap#previousVisible`

###### Type

```ts
boolean
```

### `WarpedMap#projectedGcps`

###### Type

```ts
Array<Gcp>
```

### `WarpedMap#projectedGeoAffineTransform`

###### Type

```ts
[number, number, number, number, number, number]
```

### `WarpedMap#projectedGeoAppliedMask`

###### Type

```ts
Array<Point>
```

### `WarpedMap#projectedGeoAppliedMaskBbox`

###### Type

```ts
[number, number, number, number]
```

### `WarpedMap#projectedGeoAppliedMaskRectangle`

###### Type

```ts
[Point, Point, Point, Point]
```

### `WarpedMap#projectedGeoBufferedViewportRectangleBboxForViewport?`

###### Type

```ts
[number, number, number, number]
```

### `WarpedMap#projectedGeoBufferedViewportRectangleForViewport?`

###### Type

```ts
[Point, Point, Point, Point]
```

### `WarpedMap#projectedGeoFullMask`

###### Type

```ts
Array<Point>
```

### `WarpedMap#projectedGeoFullMaskBbox`

###### Type

```ts
[number, number, number, number]
```

### `WarpedMap#projectedGeoFullMaskRectangle`

###### Type

```ts
[Point, Point, Point, Point]
```

### `WarpedMap#projectedGeoMask`

###### Type

```ts
Array<Point>
```

### `WarpedMap#projectedGeoMaskBbox`

###### Type

```ts
[number, number, number, number]
```

### `WarpedMap#projectedGeoMaskRectangle`

###### Type

```ts
[Point, Point, Point, Point]
```

### `WarpedMap#projectedGeoPoints`

###### Type

```ts
Array<Point>
```

### `WarpedMap#projectedGeoPreviousAffineTransform`

###### Type

```ts
[number, number, number, number, number, number]
```

### `WarpedMap#projectedGeoPreviousTransformedResourcePoints`

###### Type

```ts
Array<Point>
```

### `WarpedMap#projectedGeoTransformedResourcePoints`

###### Type

```ts
Array<Point>
```

### `WarpedMap#projectedPreviousTransformer`

###### Type

```ts
ProjectedGcpTransformer
```

### `WarpedMap#projectedTransformer`

###### Type

```ts
ProjectedGcpTransformer
```

### `WarpedMap#projectedTransformerCache`

###### Type

```ts
Map<TransformationType, ProjectedGcpTransformer>
```

### `WarpedMap#projectedTransformerDoubleCache`

###### Type

```ts
Map<TransformationType, Map<string, ProjectedGcpTransformer>>
```

### `WarpedMap#projection`

###### Type

```ts
{id?: string; name?: string; definition: ProjectionDefinition}
```

### `WarpedMap#resetForViewport()`

Reset the properties for the current values

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#resetPrevious()`

Reset previous transform properties to new ones (when completing an animation).

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#resourceAppliedMask`

###### Type

```ts
Array<Point>
```

### `WarpedMap#resourceAppliedMaskBbox`

###### Type

```ts
[number, number, number, number]
```

### `WarpedMap#resourceAppliedMaskRectangle`

###### Type

```ts
[Point, Point, Point, Point]
```

### `WarpedMap#resourceBufferedViewportRingBboxAndResourceMaskBboxIntersectionForViewport?`

###### Type

```ts
[number, number, number, number]
```

### `WarpedMap#resourceBufferedViewportRingBboxForViewport?`

###### Type

```ts
[number, number, number, number]
```

### `WarpedMap#resourceBufferedViewportRingForViewport?`

###### Type

```ts
Array<Point>
```

### `WarpedMap#resourceFullMask`

###### Type

```ts
Array<Point>
```

### `WarpedMap#resourceFullMaskBbox`

###### Type

```ts
[number, number, number, number]
```

### `WarpedMap#resourceFullMaskRectangle`

###### Type

```ts
[Point, Point, Point, Point]
```

### `WarpedMap#resourceMask`

###### Type

```ts
Array<Point>
```

### `WarpedMap#resourceMaskBbox`

###### Type

```ts
[number, number, number, number]
```

### `WarpedMap#resourceMaskRectangle`

###### Type

```ts
[Point, Point, Point, Point]
```

### `WarpedMap#resourcePoints`

###### Type

```ts
Array<Point>
```

### `WarpedMap#resourceToProjectedGeoScale`

###### Type

```ts
number
```

### `WarpedMap#setDefaultOptions()`

Set the defaultOptions

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#setDistortionMeasure(distortionMeasure)`

Set the distortionMeasure

###### Parameters

* `distortionMeasure?` (`DistortionMeasure | undefined`)
  * the disortion measure

###### Returns

`void`.

### `WarpedMap#setFetchableTilesForViewport(fetchableTiles)`

Set tiles for the current viewport

###### Parameters

* `fetchableTiles` (`Array<FetchableTile>`)

###### Returns

`void`.

### `WarpedMap#setGcps(gcps)`

Update the ground control points loaded from a georeferenced map to new ground control points.

###### Parameters

* `gcps` (`Array<Gcp>`)

###### Returns

`void`.

### `WarpedMap#setInternalProjection(projection)`

Set the internal projection

###### Parameters

* `projection?` (`Projection | undefined`)
  * the internal projection

###### Returns

`void`.

### `WarpedMap#setListOptions(listOptions, animationOptions)`

Set the list options

###### Parameters

* `listOptions?` (`Partial<WarpedMapOptions> | undefined`)
  * list options
* `animationOptions?` (`Partial<AnimationOptions> | undefined`)
  * Animation options

###### Returns

`object`.

### `WarpedMap#setMapAndListOptions(mapOptions, listOptions, animationOptions)`

Set the map-specific options, and the list options

###### Parameters

* `mapOptions?` (`Partial<WarpedMapOptions> | undefined`)
  * Map-specific options
* `listOptions?` (`Partial<WarpedMapOptions> | undefined`)
  * list options
* `animationOptions?` (`Partial<AnimationOptions & AnimationInternalOptions> | undefined`)
  * Animation options

###### Returns

`object`.

### `WarpedMap#setMapOptions(mapOptions, animationOptions)`

Set the map-specific options

###### Parameters

* `mapOptions?` (`Partial<WarpedMapOptions> | undefined`)
  * Map-specific options
* `animationOptions?` (`Partial<AnimationOptions & AnimationInternalOptions> | undefined`)
  * Animation options

###### Returns

`object`.

### `WarpedMap#setOverviewFetchableTilesForViewport(overviewFetchableTiles)`

Set overview tiles for the current viewport

###### Parameters

* `overviewFetchableTiles` (`Array<FetchableTile>`)

###### Returns

`void`.

### `WarpedMap#setOverviewTileZoomLevelForViewport(tileZoomLevel)`

Set the overview tile zoom level for the current viewport

###### Parameters

* `tileZoomLevel?` (`TileZoomLevel | undefined`)
  * tile zoom level for the current viewport

###### Returns

`void`.

### `WarpedMap#setProjectedGeoBufferedViewportRectangleForViewport(projectedGeoBufferedViewportRectangle)`

Set projectedGeoBufferedViewportRectangle for the current viewport

###### Parameters

* `projectedGeoBufferedViewportRectangle?` (`Rectangle | undefined`)

###### Returns

`void`.

### `WarpedMap#setProjection(projection)`

Set the projection

###### Parameters

* `projection?` (`Projection | undefined`)
  * the projection

###### Returns

`void`.

### `WarpedMap#setResourceBufferedViewportRingBboxAndResourceAppliedMaskBboxIntersectionForViewport(resourceBufferedViewportRingBboxAndResourceAppliedMaskBboxIntersection)`

Set resourceBufferedViewportRingBboxAndResourceAppliedMaskBboxIntersection for the current viewport

###### Parameters

* `resourceBufferedViewportRingBboxAndResourceAppliedMaskBboxIntersection?` (`Bbox | undefined`)

###### Returns

`void`.

### `WarpedMap#setResourceBufferedViewportRingForViewport(resourceBufferedViewportRing)`

Set resourceBufferedViewportRing for the current viewport

###### Parameters

* `resourceBufferedViewportRing?` (`Ring | undefined`)

###### Returns

`void`.

### `WarpedMap#setResourceMask()`

Update the resource mask loaded from a georeferenced map to a new mask.

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#setTileZoomLevelForViewport(tileZoomLevel)`

Set the tile zoom level for the current viewport

###### Parameters

* `tileZoomLevel?` (`TileZoomLevel | undefined`)
  * tile zoom level for the current viewport

###### Returns

`void`.

### `WarpedMap#setTransformationType(transformationType)`

Set the transformationType

###### Parameters

* `transformationType` (`  | 'helmert'
    | 'linear'
    | 'polynomial'
    | 'polynomial1'
    | 'polynomial2'
    | 'polynomial3'
    | 'projective'
    | 'straight'
    | 'thinPlateSpline'`)

###### Returns

`void`.

### `WarpedMap#shouldRenderLines()`

###### Parameters

There are no parameters.

###### Returns

`boolean`.

### `WarpedMap#shouldRenderMap(_partialOptions)`

###### Parameters

* `_partialOptions?` (`Partial<ShouldRenderOptions> | undefined`)

###### Returns

`boolean`.

### `WarpedMap#shouldRenderPoints()`

###### Parameters

There are no parameters.

###### Returns

`boolean`.

### `WarpedMap#tileSize?`

###### Type

```ts
[number, number]
```

### `WarpedMap#tileZoomLevelForViewport?`

###### Type

```ts
{
  scaleFactor: number
  width: number
  height: number
  originalWidth: number
  originalHeight: number
  columns: number
  rows: number
}
```

### `WarpedMap#transformationType`

###### Type

```ts
  | 'helmert'
  | 'linear'
  | 'polynomial'
  | 'polynomial1'
  | 'polynomial2'
  | 'polynomial3'
  | 'projective'
  | 'straight'
  | 'thinPlateSpline'
```

### `WarpedMap#updateAppliedGeoMask()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#updateFullGeoMask()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#updateGcpsProperties()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#updateGeoMask()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#updateGeoMaskProperties()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#updateProjectedAppliedGeoMask()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#updateProjectedFullGeoMask()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#updateProjectedGeoMask()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#updateProjectedGeoMaskProperties()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#updateProjectedTransformer()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#updateProjectedTransformerProperties()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#updateResourceMaskProperties()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#updateResourceToProjectedGeoScale()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMap#visibilityOpacity`

###### Type

```ts
number
```

### `WarpedMap#visible`

###### Type

```ts
boolean
```

### `WarpedMap.getDefaultOptions()`

Get default options

###### Parameters

There are no parameters.

###### Returns

`{ fetchFn?: FetchFn; gcps: Gcp[]; resourceMask: Ring; transformationType: TransformationType; internalProjection: Projection; projection: Projection; visible: boolean; ... 5 more ...; projectedGeoAffineTransform: AffineTransform; }`.

### `WarpedMap.getDefaultWithoutGeoreferencedMapOptions()`

Get default options without the options overwritten by the georeferenced map

###### Parameters

There are no parameters.

###### Returns

`{
  fetchFn?: FetchFn | undefined
  projection: Projection
  visible: boolean
  anticipateVisibility: boolean
  overviewTilesSelection: 'highest' | 'lowest'
  overviewTilesMaxResolution: number | undefined
  distortionMeasure: DistortionMeasure | undefined
  applyMask: boolean
  projectedGeoAffineTransform: AffineTransform
}`.

### `new WarpedMapErrorEvent(error, data, type)`

###### Parameters

* `error` (`Error`)
* `data?` (`Partial<WarpedMapEventData> | undefined`)
* `type` (`WarpedMapEventType | undefined`)

###### Returns

`WarpedMapErrorEvent`.

###### Extends

* `WarpedMapEvent`

### `WarpedMapErrorEvent#error`

###### Type

```ts
Error
```

### `new WarpedMapEvent(type, data)`

###### Parameters

* `type` (`"allrequestedtilesloaded" | "animatedchange" | "changed" | "cleared" | "error" | "firstmaptileloaded" | "imageinfofetcherror" | "imageinfosadded" | "imageloaded" | "immediatechange" | ... 11 more ... | "warpedmapremoved"`)
* `data?` (`Partial<WarpedMapEventData> | undefined`)

###### Returns

`WarpedMapEvent`.

###### Extends

* `Event`

### `WarpedMapEvent#data?`

###### Type

```ts
{ mapIds?: Array<string> | undefined; imageId?: string | undefined; imageInfoUrl?: string | undefined; errorKind?: string | undefined; corsLikely?: boolean | undefined; status?: number | undefined; tileUrl?: string | undefined; optionKeys?: Array<string> | undefined; animationOptions?: Partial<...> | undefined; spri...
```

### `WarpedMapEvent#error?`

###### Type

```ts
Error
```

### `new WarpedMapList(options)`

Creates an instance of a WarpedMapList

###### Parameters

* `options?` (`Partial<WarpedMapListOptions<W>> | undefined`)
  * Options of this list, which will be set on newly added maps as their list options

###### Returns

`WarpedMapList<W>`.

###### Extends

* `EventTarget`

### `WarpedMapList#DEFAULT_WARPED_MAP_LIST_OPTIONS`

###### Type

```ts
SpecificWarpedMapListOptions<W> & Partial<WebGL2WarpedMapOptions>
```

### `WarpedMapList#addGeoreferenceAnnotation(annotation, mapOptions, batchOptions)`

Parses an annotation and adds its georeferenced map to this list

###### Parameters

* `annotation` (`unknown`)
  * Annotation
* `mapOptions?` (`Partial<GetWarpedMapOptions<W>> | undefined`)
  * Map options
* `batchOptions?` (`Partial<BatchOptions> | undefined`)
  * Batch options

###### Returns

Batch results of the maps that were added (`Array<BatchMapResult>`).

### `WarpedMapList#addGeoreferencedMap(georeferencedMap, mapOptions)`

Adds a georeferenced map to this list

###### Parameters

* `georeferencedMap` (`unknown`)
  * Georeferenced Map
* `mapOptions?` (`Partial<GetWarpedMapOptions<W>> | undefined`)
  * Map options

###### Returns

Map ID of the map that was added (`string`).

### `WarpedMapList#addGeoreferencedMaps(georeferencedMaps, mapOptions, batchOptions)`

Adds georeferenced maps

###### Parameters

* `georeferencedMaps` (`unknown`)
  * Georeferenced Maps
* `mapOptions?` (`Partial<GetWarpedMapOptions<W>> | undefined`)
  * Map options
* `batchOptions?` (`Partial<BatchOptions> | undefined`)
  * Batch options

###### Returns

Batch results of the maps that were added (`Array<BatchMapResult>`).

### `WarpedMapList#addImageInfos(imageInfos)`

Adds image informations, parses them to images and adds them to the image cache

###### Parameters

* `imageInfos` (`Array<unknown>`)
  * Image informations

###### Returns

Image IDs of the image informations that were added (`Array<string>`).

### `WarpedMapList#bringMapsForward(mapIds)`

Change the z-index of the specified maps to bring them forward

###### Parameters

* `mapIds` (`Iterable<string>`)
  * Map IDs

###### Returns

`void`.

### `WarpedMapList#bringMapsToFront(mapIds)`

Change the z-index of the specified maps to bring them to front

###### Parameters

* `mapIds` (`Iterable<string>`)
  * Map IDs

###### Returns

`void`.

### `WarpedMapList#clear()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMapList#destroy()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WarpedMapList#getDefaultOptions()`

Get the default options of the list

###### Parameters

There are no parameters.

###### Returns

`SpecificWarpedMapListOptions<W> &
  Partial<WebGL2WarpedMapOptions> &
  GetWarpedMapOptions<W>`.

### `WarpedMapList#getListOptions()`

Get the options of this list

###### Parameters

There are no parameters.

###### Returns

`{ fetchFn?: FetchFn | undefined; gcps?: Array<Gcp> | undefined; resourceMask?: Ring | undefined; transformationType?: TransformationType | undefined; ... 65 more ...; batchFailureMode?: BatchFailureMode | undefined; }`.

### `WarpedMapList#getMapDefaultOptions(mapId)`

Get the default options of a map

These come from the default option settings for WebGL2WarpedMaps and the map's georeferenced map proporties

###### Parameters

* `mapId` (`string`)
  * Map ID for which the options apply

###### Returns

`GetWarpedMapOptions<W> | undefined`.

### `WarpedMapList#getMapIds(partialOptions)`

Get mapIds for selected maps

The options allow to select maps in one of the following ways:

* select specific mapIds
* select maps that overlap with a given point. Use geoPoint or projectedGeoPoint. Optionally specify projection for projectedGeoPoint. Use applyMask and applyAffineTransform to specify which mask should be used when computing overlap.
* select maps whose bbox overlap with the specified bbox. Use geoBbox or projectedGeoBbox. Optionally specify projection for projectedGeoBbox. Use applyMask and applyAffineTransform to specify which mask should be used when computing overlap.

The options also allow to improve the resulting selection:

* filter for visible maps
* sort the result by z-index

###### Parameters

* `partialOptions?` (`  | Partial<
        MaskOptions & {
          onlyVisible?: boolean
          mapIds?: Iterable<string>
          geoPoint?: Point
          geoBbox?: Bbox
          projectedGeoPoint?: Point
          projectedGeoBbox?: Bbox
          sorted: boolean
        } & ProjectionOptions     >
    | undefined`)
  * Selection and projection options, defaults to all maps, applied mask and current projection

###### Returns

mapIds (`Array<string>`).

### `WarpedMapList#getMapMapOptions(mapId)`

Get the map-specific options of a map

###### Parameters

* `mapId` (`string`)
  * Map ID for which the options apply

###### Returns

`Partial<GetWarpedMapOptions<W>> | undefined`.

### `WarpedMapList#getMapOptions(mapId)`

Get the options of a map

These options are the result of merging the default, georeferenced map,
list and map-specific options of that map.

###### Parameters

* `mapId` (`string`)
  * Map ID for which the options apply

###### Returns

`GetWarpedMapOptions<W> | undefined`.

### `WarpedMapList#getMapZIndex(mapId)`

Get the z-index of a map

###### Parameters

* `mapId` (`string`)
  * Map ID for which to get the z-index

###### Returns

`number | undefined`.

### `WarpedMapList#getMapsBbox(options)`

Get the bounding box of the maps in this list

The result is returned in lon-lat `EPSG:4326` by default.

###### Parameters

* `options?` (`  | Partial<
        MaskOptions & {
          onlyVisible?: boolean
          mapIds?: Iterable<string>
          geoPoint?: Point
          geoBbox?: Bbox
          projectedGeoPoint?: Point
          projectedGeoBbox?: Bbox
          sorted: boolean
        } & ProjectionOptions     >
    | undefined`)
  * Selection and projection options, defaults to all maps, applied mask and current projection

###### Returns

The bbox of all selected maps, in the chosen projection, or undefined if there were no maps matching the selection (`Bbox | undefined`).

### `WarpedMapList#getMapsCenter(options)`

Get the center of the bounding box of the maps in this list

The result is returned in lon-lat `EPSG:4326` by default.

###### Parameters

* `options?` (`  | Partial<
        MaskOptions & {
          onlyVisible?: boolean
          mapIds?: Iterable<string>
          geoPoint?: Point
          geoBbox?: Bbox
          projectedGeoPoint?: Point
          projectedGeoBbox?: Bbox
          sorted: boolean
        } & ProjectionOptions     >
    | undefined`)
  * Selection and projection options, defaults to all maps, applied mask and current projection

###### Returns

The center of the bbox of all selected maps, in the chosen projection, or undefined if there were no maps matching the selection (`Point | undefined`).

### `WarpedMapList#getMapsConvexHull(options)`

Get the convex hull of the maps in this list

The result is returned in lon-lat `EPSG:4326` by default.

###### Parameters

* `options?` (`  | Partial<
        MaskOptions & {
          onlyVisible?: boolean
          mapIds?: Iterable<string>
          geoPoint?: Point
          geoBbox?: Bbox
          projectedGeoPoint?: Point
          projectedGeoBbox?: Bbox
          sorted: boolean
        } & ProjectionOptions     >
    | undefined`)
  * Selection and projection options, defaults to all maps, applied mask and current projection

###### Returns

The convex hull of all selected maps, in the chosen projection, or undefined if there were no maps matching the selection (`Ring | undefined`).

### `WarpedMapList#getOptions()`

Get the options of this list

###### Parameters

There are no parameters.

###### Returns

`{ fetchFn?: FetchFn | undefined; gcps?: Array<Gcp> | undefined; resourceMask?: Ring | undefined; transformationType?: TransformationType | undefined; ... 65 more ...; batchFailureMode?: BatchFailureMode | undefined; }`.

### `WarpedMapList#getWarpedMap(mapId)`

Get the WarpedMap instance for a map

###### Parameters

* `mapId` (`string`)
  * Map ID of the requested WarpedMap instance

###### Returns

WarpedMap instance, or undefined (`W | undefined`).

### `WarpedMapList#getWarpedMaps(partialOptions)`

Get the WarpedMap instances for selected maps

The options allow to select maps in one of the following ways:

* select specific mapIds
* select maps that overlap with a given point. Use geoPoint or projectedGeoPoint. Optionally specify projection for projectedGeoPoint. Use applyMask and applyAffineTransform to specify which mask should be used when computing overlap.
* select maps whose bbox overlap with the specified bbox. Use geoBbox or projectedGeoBbox. Optionally specify projection for projectedGeoBbox. Use applyMask and applyAffineTransform to specify which mask should be used when computing overlap.

The options also allow to improve the resulting selection:

* filter for visible maps
* sort the result by z-index

###### Parameters

* `partialOptions?` (`  | Partial<
        MaskOptions & {
          onlyVisible?: boolean
          mapIds?: Iterable<string>
          geoPoint?: Point
          geoBbox?: Bbox
          projectedGeoPoint?: Point
          projectedGeoBbox?: Bbox
          sorted: boolean
        } & ProjectionOptions     >
    | undefined`)
  * Selection and projection options, defaults to all maps, applied mask and current projection

###### Returns

WarpedMap instances (`Array<W>`).

### `WarpedMapList#imagesById`

###### Type

```ts
Map<string, Image>
```

### `WarpedMapList#options`

###### Type

```ts
SpecificWarpedMapListOptions<W> & Partial<WebGL2WarpedMapOptions>
```

### `WarpedMapList#orderMapIdsByZIndex(mapId0, mapId1)`

Order mapIds

Use this as anonymous sort function in Array.prototype.sort()

###### Parameters

* `mapId0` (`string`)
* `mapId1` (`string`)

###### Returns

`number`.

### `WarpedMapList#projectedGeoAffineTransformedFullMaskRTree?`

###### Type

```ts
RTree
```

### `WarpedMapList#projectedGeoAffineTransformedMaskRTree?`

###### Type

```ts
RTree
```

### `WarpedMapList#projectedGeoFullMaskRTree?`

###### Type

```ts
RTree
```

### `WarpedMapList#projectedGeoMaskRTree?`

###### Type

```ts
RTree
```

### `WarpedMapList#removeGeoreferenceAnnotation(annotation, batchOptions)`

Parses an annotation and removes its georeferenced map from this list

###### Parameters

* `annotation` (`unknown`)
  * Georeference Annotation
* `batchOptions?` (`Partial<BatchOptions> | undefined`)
  * Batch options

###### Returns

Batch results of the maps that were removed (`Array<BatchMapResult>`).

### `WarpedMapList#removeGeoreferencedMap(georeferencedMap)`

Removes a georeferenced map from this list

###### Parameters

* `georeferencedMap` (`unknown`)
  * Georeferenced Map

###### Returns

Map ID of the removed map, or an error (`string`).

### `WarpedMapList#removeGeoreferencedMapById(mapId)`

Removes a georeferenced map from the list by its ID

###### Parameters

* `mapId` (`string`)
  * Map ID

###### Returns

Map ID of the removed map (`string`).

### `WarpedMapList#removeGeoreferencedMaps(georeferencedMaps, batchOptions)`

Removes georeferenced maps from this list

###### Parameters

* `georeferencedMaps` (`unknown`)
  * Georeferenced Maps
* `batchOptions?` (`Partial<BatchOptions> | undefined`)
  * Batch options

###### Returns

Map ID of the removed map, or an error (`Array<BatchMapResult>`).

### `WarpedMapList#resetListOptions(listOptionKeys, animationOptions)`

Reset the list options

Undefined option keys reset all options

###### Parameters

* `listOptionKeys?` (`Array<"animatedOptions" | "anticipateVisibility" | "applyMask" | "batchFailureMode" | "colorize" | "colorizeColor" | "createRTree" | "debugTiles" | "debugTriangles" | "distortionColor00" | ... 59 more ... | "warpedMapFactory"> | undefined`)
  * Keys of the list options to reset
* `animationOptions?` (`Partial<AnimationOptions> | undefined`)
  * Animation options

###### Returns

`void`.

### `WarpedMapList#resetMapsAndListOptions(mapIds, mapsOptionKeys, listOptionKeys, animationOptions)`

Reset the map-specific options of the specified maps, and the list options

Omitting `mapsOptionKeys` or `listOptionKeys` resets all options for that scope;
passing an empty array resets none.

###### Parameters

* `mapIds` (`Array<string>`)
  * IDs of the maps whose options to reset
* `mapsOptionKeys?` (`GetWarpedMapOptionKeys<W> | undefined`)
  * Keys of the map-specific options to reset
* `listOptionKeys?` (`Array<"animatedOptions" | "anticipateVisibility" | "applyMask" | "batchFailureMode" | "colorize" | "colorizeColor" | "createRTree" | "debugTiles" | "debugTriangles" | "distortionColor00" | ... 59 more ... | "warpedMapFactory"> | undefined`)
  * Keys of the list options to reset
* `animationOptions?` (`Partial<AnimationOptions> | undefined`)
  * Animation options

###### Returns

`void`.

### `WarpedMapList#resetMapsOptions(mapIds, mapsOptionKeys, animationOptions)`

Reset the map-specific options of the specified maps

Omitting `mapsOptionKeys` resets all options; passing an empty array resets none.

###### Parameters

* `mapIds` (`Array<string>`)
  * IDs of the maps whose options to reset
* `mapsOptionKeys?` (`GetWarpedMapOptionKeys<W> | undefined`)
  * Keys of the options to reset
* `animationOptions?` (`Partial<AnimationOptions> | undefined`)
  * Animation options

###### Returns

`void`.

### `WarpedMapList#sendMapsBackward(mapIds)`

Change the zIndex of the specified maps to send them backward

###### Parameters

* `mapIds` (`Iterable<string>`)
  * Map IDs

###### Returns

`void`.

### `WarpedMapList#sendMapsToBack(mapIds)`

Change the z-index of the specified maps to send them to back

###### Parameters

* `mapIds` (`Iterable<string>`)
  * Map IDs

###### Returns

`void`.

### `WarpedMapList#setListOptions(listOptions, animationOptions)`

Set the options of this list

Note: Map-specific options set here will be passed to newly added maps.

###### Parameters

* `listOptions?` (`Partial<WarpedMapListOptions<W>> | undefined`)
  * List Options
* `animationOptions?` (`Partial<AnimationOptions> | undefined`)
  * Animation options

###### Returns

`void`.

### `WarpedMapList#setMapsAndListOptions(mapIds, mapsOptions, listOptions, animationOptions)`

Set the map-specific options of the specified maps, and the list options

Useful when map-specific options are changed for multiple maps at once,
together with the list options, but only one animation should be fired.

###### Parameters

* `mapIds` (`Array<string>`)
  * IDs of the maps whose options to set
* `mapsOptions?` (`Partial<GetWarpedMapOptions<W>> | undefined`)
  * Map-specific options to apply to each of those maps
* `listOptions?` (`Partial<WarpedMapListOptions<W>> | undefined`)
  * List options to apply
* `animationOptions?` (`Partial<AnimationOptions> | undefined`)
  * Animation options

###### Returns

`void`.

### `WarpedMapList#setMapsOptions(mapIds, mapsOptions, animationOptions)`

Set the map-specific options of the specified maps

Useful when map-specific options are changed for multiple maps at once,
but only one animation should be fired.

###### Parameters

* `mapIds` (`Array<string>`)
  * Map IDs of the maps whose options to set
* `mapsOptions?` (`Partial<GetWarpedMapOptions<W>> | undefined`)
  * Map-specific options to apply to each of those maps
* `animationOptions?` (`Partial<AnimationOptions> | undefined`)
  * Animation options

###### Returns

`void`.

### `WarpedMapList#setOptions(listOptions)`

Set the options

Note: This doesn't set the list options on the maps and doesn't update the maps. This is done using setListOptions().
Note: Map-specific options set here will be passed to newly added maps.

###### Parameters

* `listOptions?` (`Partial<WarpedMapListOptions<W>> | undefined`)
  * List Options

###### Returns

`void`.

### `WarpedMapList#updateWarpedMapsUsingFactory(batchOptions)`

Update the maps in the list using the warpedMapFactory

This function is used when creating a WarpedMapList from scratch
and later including it in a specific renderer (e.g. a WebGL2Renderer)
which has a specific warpedMapFactory (e.g. including the WebGL context)
which could not be applied in the initial WarpedMapList.
This function recreates the WarpedMaps using the factory.

It is import to do this after the event listeners on the warpedmaplist
are added to the renderer, so the WARPEDMAPADDED event is passed.

###### Parameters

* `batchOptions?` (`Partial<BatchOptions> | undefined`)
  * Batch options

###### Returns

`Array<BatchMapResult>`.

### `WarpedMapList#warpedMapsById`

###### Type

```ts
Map<string, W>
```

### `WarpedMapList#zIndices`

###### Type

```ts
Map<string, number>
```

### `WarpedMapListOptions`

###### Type

```ts
SpecificWarpedMapListOptions<W> & Partial<WebGL2WarpedMapOptions>
```

### `WarpedMapOptions`

###### Fields

* `anticipateVisibility` (`boolean`)
* `applyMask` (`boolean`)
* `distortionMeasure` (`DistortionMeasure | undefined`)
* `fetchFn?` (`(
    input: Request | string | URL,
    init?: RequestInit
  ) => Promise<Response>`)
* `gcps` (`Array<Gcp>`)
* `internalProjection` (`{id?: string; name?: string; definition: ProjectionDefinition}`)
* `overviewTilesMaxResolution` (`number | undefined`)
* `overviewTilesSelection` (`'highest' | 'lowest'`)
* `projectedGeoAffineTransform` (`[number, number, number, number, number, number]`)
* `projection` (`{id?: string; name?: string; definition: ProjectionDefinition}`)
* `resourceMask` (`Array<Point>`)
* `transformationType` (`  | 'helmert'
    | 'linear'
    | 'polynomial'
    | 'polynomial1'
    | 'polynomial2'
    | 'polynomial3'
    | 'projective'
    | 'straight'
    | 'thinPlateSpline'`)
* `visible` (`boolean`)

### `WarpedMapWithoutGeoreferencedMapOptions`

###### Type

```ts
{
  fetchFn?: FetchFn | undefined
  projection: Projection
  visible: boolean
  anticipateVisibility: boolean
  overviewTilesSelection: 'highest' | 'lowest'
  overviewTilesMaxResolution: number | undefined
  distortionMeasure: DistortionMeasure | undefined
  applyMask: boolean
  projectedGeoAffineTransform: AffineTransform
}
```

### `new IntArrayRenderer(getImageData, getImageDataValue, getImageDataSize, options)`

###### Parameters

* `getImageData` (`(data: Uint8ClampedArray) => D`)
* `getImageDataValue` (`(data: D, index: number) => number`)
* `getImageDataSize` (`(data: D) => Size`)
* `options?` (`Partial<IntArrayRenderOptions> | undefined`)

###### Returns

`IntArrayRenderer<D>`.

###### Extends

* `BaseRenderer`
* `Renderer`

### `IntArrayRenderer#getImageDataSize`

###### Type

```ts
(data: D) => Size
```

### `IntArrayRenderer#getImageDataValue`

###### Type

```ts
(data: D, index: number) => number
```

### `IntArrayRenderer#render(viewport)`

Render the map for a given viewport.

###### Parameters

* `viewport` (`Viewport`)
  * the viewport to render

###### Returns

`Promise<Uint8ClampedArray<ArrayBufferLike>>`.

### `new CanvasRenderer(canvas, options)`

###### Parameters

* `canvas` (`HTMLCanvasElement | OffscreenCanvas`)
* `options?` (`Partial<CanvasRenderOptions> | undefined`)

###### Returns

`CanvasRenderer`.

###### Extends

* `BaseRenderer`
* `Renderer`

### `CanvasRenderer#canvas`

###### Type

```ts
HTMLCanvasElement | OffscreenCanvas
```

### `CanvasRenderer#context`

###### Type

```ts
CanvasRenderingContext2D
```

### `CanvasRenderer#render(viewport)`

Render the map for a given viewport.

If no viewport is specified, a viewport is deduced based on the WarpedMapList and canvas width and hight.

###### Parameters

* `viewport?` (`Viewport | undefined`)
  * the viewport to render

###### Returns

`Promise<void>`.

### `SpecificWebGL2RenderOptions`

###### Fields

* `warpedMapFactory` (`(mapId: string, georeferencedMap: GeoreferencedMap, listOptions?: Partial<WarpedMapListOptions<WebGL2WarpedMap>> | undefined, mapOptions?: Partial<...> | undefined) => WebGL2WarpedMap`)

### `SpecificWebGL2WarpedMapOptions`

###### Fields

* `colorize` (`boolean`)
* `colorizeColor` (`string`)
* `debugTiles` (`boolean`)
* `debugTriangles` (`boolean`)
* `distortionColor00` (`string`)
* `distortionColor01` (`string`)
* `distortionColor1` (`string`)
* `distortionColor2` (`string`)
* `distortionColor3` (`string`)
* `opacity` (`number`)
* `removeColor` (`boolean`)
* `removeColorColor` (`string`)
* `removeColorHardness` (`number`)
* `removeColorThreshold` (`number`)
* `renderAppliedMask` (`boolean`)
* `renderAppliedMaskBorderColor?` (`string`)
* `renderAppliedMaskBorderSize?` (`number`)
* `renderAppliedMaskColor?` (`string`)
* `renderAppliedMaskSize?` (`number`)
* `renderFullMask` (`boolean`)
* `renderFullMaskBorderColor?` (`string`)
* `renderFullMaskBorderSize?` (`number`)
* `renderFullMaskColor?` (`string`)
* `renderFullMaskSize?` (`number`)
* `renderGcps` (`boolean`)
* `renderGcpsBorderColor?` (`string`)
* `renderGcpsBorderSize?` (`number`)
* `renderGcpsColor?` (`string`)
* `renderGcpsSize?` (`number`)
* `renderGrid` (`boolean`)
* `renderGridColor` (`string`)
* `renderLines?` (`boolean`)
* `renderMaps?` (`boolean`)
* `renderMask` (`boolean`)
* `renderMaskBorderColor?` (`string`)
* `renderMaskBorderSize?` (`number`)
* `renderMaskColor?` (`string`)
* `renderMaskSize?` (`number`)
* `renderPoints?` (`boolean`)
* `renderTransformedGcps` (`boolean`)
* `renderTransformedGcpsBorderColor?` (`string`)
* `renderTransformedGcpsBorderSize?` (`number`)
* `renderTransformedGcpsColor?` (`string`)
* `renderTransformedGcpsSize?` (`number`)
* `renderVectors` (`boolean`)
* `renderVectorsBorderColor?` (`string`)
* `renderVectorsBorderSize?` (`number`)
* `renderVectorsColor?` (`string`)
* `renderVectorsSize?` (`number`)
* `saturation` (`number`)

### `WebGL2RenderOptions`

###### Type

```ts
SpecificWebGL2RenderOptions &
  SpecificBaseRenderOptions<WebGL2WarpedMap> &
  Partial<WarpedMapListOptions<WebGL2WarpedMap>>
```

### `new WebGL2Renderer(gl, options)`

Creates an instance of WebGL2Renderer.

###### Parameters

* `gl` (`WebGL2RenderingContext`)
  * WebGL 2 rendering context
* `options?` (`Partial<WebGL2RenderOptions> | undefined`)
  * options

###### Returns

`WebGL2Renderer`.

###### Extends

* `BaseRenderer`
* `Renderer`

### `WebGL2Renderer#DEFAULT_SPECIFIC_WEBGL2_RENDER_OPTIONS`

###### Type

```ts
{warpedMapFactory: WarpedMapFactory<WebGL2WarpedMap>}
```

### `WebGL2Renderer#animatedChange(event)`

###### Parameters

* `event` (`Event`)

###### Returns

`void`.

### `WebGL2Renderer#animating`

###### Type

```ts
false
```

### `WebGL2Renderer#animationProgress`

###### Type

```ts
0
```

### `WebGL2Renderer#animationStart`

###### Type

```ts
number | undefined
```

### `WebGL2Renderer#clear()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WebGL2Renderer#clearMap(mapId)`

###### Parameters

* `mapId` (`string`)

###### Returns

`void`.

### `WebGL2Renderer#contextLost()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WebGL2Renderer#contextRestored()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WebGL2Renderer#destroy()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WebGL2Renderer#disableRender`

###### Type

```ts
false
```

### `WebGL2Renderer#getDefaultOptions()`

Get the default options of the renderer and list

###### Parameters

There are no parameters.

###### Returns

`SpecificWebGL2RenderOptions &
  SpecificBaseRenderOptions<WebGL2WarpedMap> &
  Partial<WarpedMapListOptions<WebGL2WarpedMap>> &
  SpecificWebGL2WarpedMapOptions &
  SpecificTriangulatedWarpedMapOptions &
  WarpedMapOptions`.

### `WebGL2Renderer#gl`

###### Type

```ts
WebGL2RenderingContext
```

### `WebGL2Renderer#imageInfoFetchError(event)`

###### Parameters

* `event` (`Event`)

###### Returns

`void`.

### `WebGL2Renderer#imageLoaded(event)`

###### Parameters

* `event` (`Event`)

###### Returns

`void`.

### `WebGL2Renderer#immediateChange(event)`

###### Parameters

* `event` (`Event`)

###### Returns

`void`.

### `WebGL2Renderer#initializeWebGL(gl, mapProgram, linesProgram, pointsProgram, workerPool, defaultSpecificWebGL2RenderOptions)`

###### Parameters

* `gl` (`WebGL2RenderingContext`)
* `mapProgram` (`WebGLProgram`)
* `linesProgram` (`WebGLProgram`)
* `pointsProgram` (`WebGLProgram`)
* `workerPool` (`WorkerPool<{
    getImageBitmap(
      tileUrl: string,
      onAbort: () => void,
      fetchFn: FetchFn | undefined,
      width: number,
      height: number
    ): Promise<ImageBitmap>
  }>`)
* `defaultSpecificWebGL2RenderOptions` (`{warpedMapFactory: WarpedMapFactory<WebGL2WarpedMap>}`)

###### Returns

`void`.

### `WebGL2Renderer#lastAnimationFrameRequestId`

###### Type

```ts
number | undefined
```

### `WebGL2Renderer#linesProgram`

###### Type

```ts
WebGLProgram
```

### `WebGL2Renderer#mapProgram`

###### Type

```ts
WebGLProgram
```

### `WebGL2Renderer#mapTileDeleted(event)`

###### Parameters

* `event` (`Event`)

###### Returns

`void`.

### `WebGL2Renderer#mapTileLoaded(event)`

###### Parameters

* `event` (`Event`)

###### Returns

`void`.

### `WebGL2Renderer#options`

###### Type

```ts
SpecificWebGL2RenderOptions &
  SpecificBaseRenderOptions<WebGL2WarpedMap> &
  Partial<WarpedMapListOptions<WebGL2WarpedMap>>
```

### `WebGL2Renderer#pointsProgram`

###### Type

```ts
WebGLProgram
```

### `WebGL2Renderer#prepareChange(event)`

###### Parameters

* `event` (`Event`)

###### Returns

`void`.

### `WebGL2Renderer#previousSignificantViewport`

###### Type

```ts
Viewport | undefined
```

### `WebGL2Renderer#render(viewport)`

Render the map for a given viewport.

If no viewport is specified the current viewport is rerendered.
If no current viewport is known, a viewport is deduced based on the WarpedMapList and canvas width and height.

###### Parameters

* `viewport?` (`Viewport | undefined`)
  * the current viewport

###### Returns

`void`.

### `WebGL2Renderer#resetPrevious(mapIds)`

###### Parameters

* `mapIds?` (`Array<string> | undefined`)

###### Returns

`void`.

### `WebGL2Renderer#shouldRequestFetchableTiles()`

###### Parameters

There are no parameters.

###### Returns

`boolean`.

### `WebGL2Renderer#updateMapsForViewport(allFechableTilesForViewport)`

###### Parameters

* `allFechableTilesForViewport` (`Array<FetchableTile>`)

###### Returns

`{
  mapsInListEntering: string[]
  mapsInListLeaving: string[]
  mapsInViewportEntering: string[]
  mapsInViewportLeaving: string[]
  mapsWithFetchableTilesForViewportEntering: string[]
  mapsWithFetchableTilesForViewportLeaving: string[]
}`.

### `WebGL2Renderer#updateVertexBuffers(mapIds)`

###### Parameters

* `mapIds?` (`Array<string> | undefined`)

###### Returns

`void`.

### `WebGL2Renderer.createPrograms(gl)`

###### Parameters

* `gl` (`WebGL2RenderingContext`)

###### Returns

`{
  mapProgram: WebGLProgram
  linesProgram: WebGLProgram
  pointsProgram: WebGLProgram
}`.

### `WebGL2Renderer.preInitializeWebGL(gl)`

###### Parameters

* `gl` (`WebGL2RenderingContext`)

###### Returns

`{ mapProgram: WebGLProgram; linesProgram: WebGLProgram; pointsProgram: WebGLProgram; workerPool: WorkerPool<{ getImageBitmap(tileUrl: string, onAbort: () => void, fetchFn: FetchFn | undefined, width: number, height: number): Promise<ImageBitmap>; }>; defaultSpecificWebGL2RenderOptions: { ...; }; }`.

### `new WebGL2WarpedMap(mapId, georeferencedMap, gl, mapProgram, linesProgram, pointsProgram, listOptions, mapOptions)`

Creates an instance of WebGL2WarpedMap.

###### Parameters

* `mapId` (`string`)
  * ID of the map
* `georeferencedMap` (`{ '@context'?: "https://schemas.allmaps.org/map/2/context.json" | undefined; type: "GeoreferencedMap"; id?: string | undefined; created?: string | undefined; modified?: string | undefined; ... 5 more ...; _allmaps?: unknown; }`)
  * Georeferenced map used to construct the WarpedMap
* `gl` (`WebGL2RenderingContext`)
  * WebGL rendering context
* `mapProgram` (`WebGLProgram`)
  * WebGL program for map
* `linesProgram` (`WebGLProgram`)
* `pointsProgram` (`WebGLProgram`)
* `listOptions?` (`Partial<WarpedMapListOptions<WebGL2WarpedMap>> | undefined`)
* `mapOptions?` (`Partial<WebGL2WarpedMapOptions> | undefined`)

###### Returns

`WebGL2WarpedMap`.

###### Extends

* `TriangulatedWarpedMap`

### `WebGL2WarpedMap#addCachedTile(cachedTile)`

Add a cached tile to this map's tile set.

This only records the tile; the actual texture upload happens later, in the
renderer's per-frame flush (which calls updateTextures), so uploads
stay bounded and frame-aligned instead of running on a per-map throttle.

###### Parameters

* `cachedTile` (`CachedTile<ImageBitmap>`)

###### Returns

`void`.

### `WebGL2WarpedMap#applyOptions(animationOptions)`

###### Parameters

* `animationOptions?` (`Partial<AnimationOptions> | undefined`)

###### Returns

`object`.

### `WebGL2WarpedMap#cachedTilesByTextureSlot`

###### Type

```ts
Map<number, CachedTile<ImageBitmap>>
```

### `WebGL2WarpedMap#cachedTilesByTileKey`

###### Type

```ts
Map<string, CachedTile<ImageBitmap>>
```

### `WebGL2WarpedMap#cachedTilesByTileUrl`

###### Type

```ts
Map<string, CachedTile<ImageBitmap>>
```

### `WebGL2WarpedMap#cachedTilesForTextureByTileUrl`

###### Type

```ts
Map<string, CachedTile<ImageBitmap>>
```

### `WebGL2WarpedMap#cachedTilesResourceOriginPointsAndSizesTexture`

###### Type

```ts
null
```

### `WebGL2WarpedMap#cachedTilesScaleFactorsTexture`

###### Type

```ts
null
```

### `WebGL2WarpedMap#cachedTilesTextureArray`

###### Type

```ts
null
```

### `WebGL2WarpedMap#cachedTilesTextureArrayAllocatedDepth`

###### Type

```ts
0
```

### `WebGL2WarpedMap#clearTextures()`

Clear textures for this map

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WebGL2WarpedMap#defaultOptions`

###### Type

```ts
SpecificWebGL2WarpedMapOptions &
  SpecificTriangulatedWarpedMapOptions &
  WarpedMapOptions
```

### `WebGL2WarpedMap#destroy()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WebGL2WarpedMap#georeferencedMapOptions`

###### Type

```ts
{ fetchFn?: FetchFn | undefined; gcps?: Array<Gcp> | undefined; resourceMask?: Ring | undefined; transformationType?: TransformationType | undefined; ... 60 more ...; debugTiles?: boolean | undefined; }
```

### `WebGL2WarpedMap#getCachedTilesAtOtherScaleFactors(tile)`

###### Parameters

* `tile` (`{
    column: number
    row: number
    tileZoomLevel: TileZoomLevel
    imageSize: Size
  }`)

###### Returns

`Array<CachedTile<ImageBitmap>>`.

### `WebGL2WarpedMap#gl`

###### Type

```ts
WebGL2RenderingContext
```

### `WebGL2WarpedMap#image`

###### Type

```ts
Image
```

### `WebGL2WarpedMap#imageId`

###### Type

```ts
string
```

### `WebGL2WarpedMap#initializeWebGL(gl, mapProgram, linesProgram, pointsProgram)`

###### Parameters

* `gl` (`WebGL2RenderingContext`)
* `mapProgram` (`WebGLProgram`)
* `linesProgram` (`WebGLProgram`)
* `pointsProgram` (`WebGLProgram`)

###### Returns

`void`.

### `WebGL2WarpedMap#invertedRenderAffineTransform`

###### Type

```ts
[number, number, number, number, number, number]
```

### `WebGL2WarpedMap#lineGroups`

###### Type

```ts
Array<never>
```

### `WebGL2WarpedMap#linesProgram`

###### Type

```ts
WebGLProgram
```

### `WebGL2WarpedMap#linesVao`

###### Type

```ts
null
```

### `WebGL2WarpedMap#listOptions`

###### Type

```ts
{ fetchFn?: FetchFn | undefined; gcps?: Array<Gcp> | undefined; resourceMask?: Ring | undefined; transformationType?: TransformationType | undefined; ... 60 more ...; debugTiles?: boolean | undefined; }
```

### `WebGL2WarpedMap#mapOptions`

###### Type

```ts
{ fetchFn?: FetchFn | undefined; gcps?: Array<Gcp> | undefined; resourceMask?: Ring | undefined; transformationType?: TransformationType | undefined; ... 60 more ...; debugTiles?: boolean | undefined; }
```

### `WebGL2WarpedMap#mapProgram`

###### Type

```ts
WebGLProgram
```

### `WebGL2WarpedMap#mapVao`

###### Type

```ts
null
```

### `WebGL2WarpedMap#options`

###### Type

```ts
SpecificWebGL2WarpedMapOptions &
  SpecificTriangulatedWarpedMapOptions &
  WarpedMapOptions
```

### `WebGL2WarpedMap#pointGroups`

###### Type

```ts
Array<never>
```

### `WebGL2WarpedMap#pointsProgram`

###### Type

```ts
WebGLProgram
```

### `WebGL2WarpedMap#pointsVao`

###### Type

```ts
null
```

### `WebGL2WarpedMap#previousCachedTilesForTextureByTileUrl`

###### Type

```ts
Map<string, CachedTile<ImageBitmap>>
```

### `WebGL2WarpedMap#reallocateTextures(depth)`

(Re)allocate the tiles texture array and the two lookup textures at the
given depth, then re-upload all currently resident tiles into their slots.

texStorage3D is immutable, so growing the depth requires a fresh texture
object. This only runs when the number of resident tiles crosses a
TEXTURE\_ARRAY\_DEPTH\_GROWTH boundary, not on every tile arrival.

###### Parameters

* `depth` (`number`)

###### Returns

`void`.

### `WebGL2WarpedMap#removeCachedTile(tileUrl)`

Remove a cached tile from this map's tile set.

As with addCachedTile, the texture is reconciled later in the
renderer's per-frame flush.

###### Parameters

* `tileUrl` (`string`)

###### Returns

whether the tile was present (and hence textures need updating) (`boolean`).

### `WebGL2WarpedMap#setDefaultOptions()`

Set the defaultOptions

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WebGL2WarpedMap#setLineGroups()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WebGL2WarpedMap#setListOptions(listOptions, animationOptions)`

Set the list options

###### Parameters

* `listOptions?` (`Partial<WebGL2WarpedMapOptions> | undefined`)
  * list options
* `animationOptions?` (`Partial<AnimationOptions> | undefined`)
  * Animation options

###### Returns

`object`.

### `WebGL2WarpedMap#setMapAndListOptions(mapOptions, listOptions, animationOptions)`

Set the map-specific options, and the list options

###### Parameters

* `mapOptions?` (`Partial<WebGL2WarpedMapOptions> | undefined`)
  * Map-specific options
* `listOptions?` (`Partial<WebGL2WarpedMapOptions> | undefined`)
  * list options
* `animationOptions?` (`Partial<AnimationOptions & AnimationInternalOptions> | undefined`)
  * Animation options

###### Returns

`object`.

### `WebGL2WarpedMap#setMapOptions(mapOptions, animationOptions)`

Set the map-specific options

###### Parameters

* `mapOptions?` (`Partial<WebGL2WarpedMapOptions> | undefined`)
  * Map-specific options
* `animationOptions?` (`Partial<AnimationOptions & AnimationInternalOptions> | undefined`)
  * Animation options

###### Returns

`object`.

### `WebGL2WarpedMap#setPointGroups()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WebGL2WarpedMap#shouldRenderLines()`

###### Parameters

There are no parameters.

###### Returns

`boolean`.

### `WebGL2WarpedMap#shouldRenderMap(partialOptions)`

###### Parameters

* `partialOptions?` (`Partial<ShouldRenderOptions> | undefined`)

###### Returns

`boolean`.

### `WebGL2WarpedMap#shouldRenderPoints()`

###### Parameters

There are no parameters.

###### Returns

`boolean`.

### `WebGL2WarpedMap#textureSlotCount`

###### Type

```ts
0
```

### `WebGL2WarpedMap#textureSlotsByTileUrl`

###### Type

```ts
Map<string, number>
```

### `WebGL2WarpedMap#tileInCachedTiles(tile)`

###### Parameters

* `tile` (`{
    column: number
    row: number
    tileZoomLevel: TileZoomLevel
    imageSize: Size
  }`)

###### Returns

`boolean`.

### `WebGL2WarpedMap#tileSize`

###### Type

```ts
[number, number]
```

### `WebGL2WarpedMap#tileToCachedTile(tile)`

###### Parameters

* `tile` (`{
    column: number
    row: number
    tileZoomLevel: TileZoomLevel
    imageSize: Size
  }`)

###### Returns

`CachedTile<ImageBitmap> | undefined`.

### `WebGL2WarpedMap#updateCachedTilesForTextures()`

###### Parameters

There are no parameters.

###### Returns

`void`.

### `WebGL2WarpedMap#updateTextures(maxUploads, deadline)`

Reconcile this map's resident texture slots with the tiles it currently
wants to show, uploading only what changed.

Uploads are bounded by two limits, whichever is hit first: a hard count cap
(`maxUploads`, a safety net) and a wall-clock `deadline` (a
`performance.now()` timestamp shared across all maps in the frame). Since
texSubImage3D blocks the main thread, the deadline is what actually keeps a
burst of arriving tiles from spiking the frame — it uploads as many as fit
in the frame's spare time and defers the rest. Any leftover is reported as
`backlog` so the renderer drains it over subsequent frames. Called from the
renderer's per-frame flush, not on a per-map throttle.

###### Parameters

* `maxUploads` (`number`)
  * Hard ceiling on uploads this call (safety net)
* `deadline` (`number`)
  * performance.now() timestamp to stop uploading at

###### Returns

the number of uploads performed and the number of tiles still
waiting (removes + adds not yet processed) (`{uploadsPerformed: number; backlog: number}`); a non-zero backlog means this
map should be flushed again on a later frame

### `WebGL2WarpedMap#updateVertexBuffers(projectedGeoToClipAffineTransform)`

###### Parameters

* `projectedGeoToClipAffineTransform` (`[number, number, number, number, number, number]`)

###### Returns

`void`.

### `WebGL2WarpedMap#updateVertexBuffersLines(projectedGeoToClipAffineTransform)`

###### Parameters

* `projectedGeoToClipAffineTransform` (`[number, number, number, number, number, number]`)

###### Returns

`void`.

### `WebGL2WarpedMap#updateVertexBuffersMap(projectedGeoToClipAffineTransform)`

###### Parameters

* `projectedGeoToClipAffineTransform` (`[number, number, number, number, number, number]`)

###### Returns

`void`.

### `WebGL2WarpedMap#updateVertexBuffersPoints(projectedGeoToClipAffineTransform)`

###### Parameters

* `projectedGeoToClipAffineTransform` (`[number, number, number, number, number, number]`)

###### Returns

`void`.

### `WebGL2WarpedMap#uploadBuffer(vao, program, data, size, name)`

###### Parameters

* `vao` (`'lines' | 'map' | 'points'`)
* `program` (`WebGLProgram`)
* `data` (`Float32Array<ArrayBufferLike>`)
* `size` (`number`)
* `name` (`string`)

###### Returns

`void`.

### `WebGL2WarpedMap#uploadTileToSlot(cachedTile, slot)`

Upload a single tile into its slot: its ImageBitmap into the texture array
layer, and its resource origin/size and scale factor into the lookup
textures.

###### Parameters

* `cachedTile` (`CachedTile<ImageBitmap>`)
* `slot` (`number`)

###### Returns

`void`.

### `WebGL2WarpedMap.getDefaultOptions()`

Get default options

###### Parameters

There are no parameters.

###### Returns

`SpecificWebGL2WarpedMapOptions &
  SpecificTriangulatedWarpedMapOptions &
  WarpedMapOptions`.

### `WebGL2WarpedMap.getDefaultWithoutGeoreferencedMapOptions()`

Get default options without the options overwritten by the georeferenced map

###### Parameters

There are no parameters.

###### Returns

`{ fetchFn?: FetchFn | undefined; projection: Projection; visible: boolean; anticipateVisibility: boolean; overviewTilesSelection: "highest" | "lowest"; ... 55 more ...; debugTiles: boolean; }`.

### `WebGL2WarpedMapOptions`

###### Type

```ts
SpecificWebGL2WarpedMapOptions &
  SpecificTriangulatedWarpedMapOptions &
  WarpedMapOptions
```

### `WebGL2WarpedMapWithoutGeoreferencedMapOptions`

###### Type

```ts
{ fetchFn?: FetchFn | undefined; projection: Projection; visible: boolean; anticipateVisibility: boolean; overviewTilesSelection: "highest" | "lowest"; overviewTilesMaxResolution: number | undefined; ... 54 more ...; debugTiles: boolean; }
```

### `EncodedOutputFormat`

###### Type

```ts
'jpeg' | 'png' | 'webp'
```

### `Interpolation`

###### Type

```ts
'bilinear' | 'cubic'
```

### `OutputFormat`

###### Type

```ts
'rgba' | EncodedOutputFormat
```

### `new WasmRenderer(wasmModule, options)`

###### Parameters

* `wasmModule` (`{ RenderContext: { new (outputWidth: number, outputHeight: number, backgroundRed: number, backgroundGreen: number, backgroundBlue: number, hasBackground: boolean): WasmRenderContext; }; ... 9 more ...; render_warped_tile_jpeg(jpeg_tiles: Uint8Array, tile_offsets: Uint32Array, tile_widths: Uint32Array, tile_heights: ...`)
* `options?` (`  | (Partial<BaseRenderOptions<TriangulatedWarpedMap>> & {
        outputFormat?: OutputFormat
        interpolation?: Interpolation
        backgroundColor?: [number, number, number]
      })
    | undefined`)

###### Returns

`WasmRenderer`.

###### Extends

* `BaseRenderer`
* `Renderer`

### `WasmRenderer#backgroundColor?`

###### Type

```ts
[number, number, number]
```

### `WasmRenderer#interpolation`

###### Type

```ts
'bilinear' | 'cubic'
```

### `WasmRenderer#outputFormat`

###### Type

```ts
'rgba' | EncodedOutputFormat
```

### `WasmRenderer#render(viewport)`

Render the map for a given viewport using WASM.

###### Parameters

* `viewport` (`Viewport`)
  * the viewport to render

###### Returns

`Promise<Uint8Array<ArrayBufferLike>>`.

### `WasmRenderer#wasmModule`

###### Type

```ts
{ RenderContext: { new (outputWidth: number, outputHeight: number, backgroundRed: number, backgroundGreen: number, backgroundBlue: number, hasBackground: boolean): WasmRenderContext; }; ... 9 more ...; render_warped_tile_jpeg(jpeg_tiles: Uint8Array, tile_offsets: Uint32Array, tile_widths: Uint32Array, tile_heights: ...
```
