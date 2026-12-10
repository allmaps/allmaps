# @allmaps/prominent-colors

Detect the most prominent colors in a decoded RGBA image or a masked region.

## API

### `detectProminentColors(pixels, size, mask)`

Group similar shades among the nontransparent pixels sampled from the thumbnail.

###### Parameters

* `pixels` (`{width: number; height: number; data: Uint8ClampedArray}`)
  * Decoded RGBA thumbnail.
* `size` (`[number, number]`)
  * Full image width and height in resource coordinates.
* `mask` (`Ring | undefined`)
  * Optional map outline in resource coordinates. Defaults to the full image.

###### Returns

Up to two RGB colors ranked by share of the sampled pixels, or an empty array if no pixels qualify (`Array<ProminentColor>`).
