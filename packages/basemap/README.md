# @allmaps/basemap

Generate MapLibre styles for viewing and georeferencing historical maps with [Protomaps](https://protomaps.com/) vector tiles.

[Try Light, Classic, Survey and Overlay in the interactive basemap guide](https://ui.allmaps.org/basemap) and copy the code for your map.

* **Light** is the default for viewing maps. Muted land and water colors keep historical imagery in focus.
* **Classic** pairs turquoise water with cream land, soft greens and white roads, drawing on the original Allmaps palette.
* **Survey** emphasizes building outlines, canals, landmarks and street names for finding matching points in Allmaps Editor.
* **Overlay** draws streets, building outlines and labels above a white background. Insert historical imagery just above the background to see modern features on top.

## Installation

```sh
pnpm add @allmaps/basemap maplibre-gl
```

## Usage

Each call returns a fresh MapLibre style. You can generate the style in a browser or Node.js.

```js
import { Map } from 'maplibre-gl'
import { basemapStyle } from '@allmaps/basemap'

const map = new Map({
  container: 'map',
  style: basemapStyle()
})
```

Choose a style and label language with an options object.

```js
const classic = basemapStyle({ style: 'classic' })
const survey = basemapStyle({ style: 'survey', lang: 'nl' })
const unlabeled = basemapStyle({ labels: false })
```

The default language is English. To use your own assets, pass `glyphs`, `sprite` or `tileJson` URLs. The vector source must follow the Protomaps basemap schema.

The previous positional call `basemapStyle('en')` still works and now returns Allmaps Light. Prefer `basemapStyle({ lang: 'en' })` for new code.

### Historical imagery

With Overlay, use `overlayLayerId` as MapLibre’s insertion point for a raster or custom layer.

```js
import { basemapStyle, overlayLayerId } from '@allmaps/basemap'

const map = new Map({
  container: 'map',
  style: basemapStyle({ style: 'overlay' })
})

map.on('load', () => {
  map.addLayer(warpedMapLayer, overlayLayerId)
})
```

### Terrain

To add [Mapterhorn](https://mapterhorn.com/) hillshade, modify the style before passing it to MapLibre.

```js
import { addRelief, basemapStyle } from '@allmaps/basemap'

const style = basemapStyle()
addRelief(style)
```

For hillshade with contour lines, use `await addTerrain(map, maplibregl)` on a MapLibre map instead. Pass the module namespace from `import * as maplibregl from 'maplibre-gl'`. Call `removeTerrain(map)` to remove both layers.

## License

MIT

## API

### `BasemapOptions`

###### Fields

* `glyphs?` (`string`)
  — MapLibre glyph URL template
* `labels?` (`boolean`)
  — include labels. Defaults to true
* `lang?` (`string`)
  — preferred label language. Defaults to English
* `sprite?` (`string`)
  — base URL of the sprite sheet
* `style?` (`'classic' | 'light' | 'overlay' | 'survey'`)
  — choose Light (default), Classic, Survey or Overlay
* `tileJson?` (`string`)
  — TileJSON URL for the Protomaps vector source

### `BasemapStyle`

A cartographic style for viewing, georeferencing or overlaying historical maps.

###### Type

```ts
'classic' | 'light' | 'overlay' | 'survey'
```

### `addRelief(style)`

Add Mapterhorn hillshade before creating the map.

###### Parameters

* `style` (`{ version: 8; name?: string; metadata?: unknown; center?: [number, number]; centerAltitude?: number; zoom?: number; bearing?: number; pitch?: number; roll?: number; state?: StateSpecification; ... 9 more ...; layers: Array<LayerSpecification>; }`)
  — basemap style to modify in place

###### Returns

Nothing (`void`).

### `addTerrain(map, maplibregl, tiles)`

Add Mapterhorn hillshade and contours to a MapLibre map.

###### Parameters

* `map` (`Map`)
  — map using an Allmaps basemap
* `maplibregl` (`{
    addProtocol: (customProtocol: string, loadFn: AddProtocolAction) => void
  }`)
  — MapLibre module namespace
* `tiles?` (`string | undefined`)
  — optional Terrarium tile URL template

###### Returns

Resolves after insertion or cancellation (`Promise<void>`).

### `basemapStyle(options, glyphs, sprite, tileJson)`

Generate a MapLibre style. Defaults to Allmaps Light in English.

###### Parameters

* `options` (`string | BasemapOptions | undefined`)
  — style settings or the legacy language code
* `glyphs?` (`string | undefined`)
  — legacy glyph URL template
* `sprite?` (`string | undefined`)
  — legacy sprite URL
* `tileJson?` (`string | undefined`)
  — legacy TileJSON URL

###### Returns

A new style that can be customized independently (`{ version: 8; name?: string; metadata?: unknown; center?: [number, number]; centerAltitude?: number; zoom?: number; bearing?: number; pitch?: number; roll?: number; state?: StateSpecification; ... 9 more ...; layers: Array<LayerSpecification>; }`).

### `overlayLayerId`

Insert historical imagery before this layer when using Overlay (`'overlay_building_fill'`).

### `removeTerrain(map)`

Remove terrain and cancel any pending terrain request.

###### Parameters

* `map` (`Map`)
  — map passed to addTerrain

###### Returns

Nothing (`void`).
