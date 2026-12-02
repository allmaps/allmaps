export {
  generateIiifChecksum,
  generateIiifChecksumSync
} from './lib/checksum.js'
export { IIIF } from './classes/iiif.js'
export { Collection, EmbeddedCollection } from './classes/collection.js'
export { Manifest, EmbeddedManifest } from './classes/manifest.js'
export { Canvas } from './classes/canvas.js'
export { Image, EmbeddedImage } from './classes/image.js'

export type { Region, Size, ImageRequest, TileZoomLevel } from '@allmaps/types'
export type {
  Tileset,
  MajorVersion,
  Metadata,
  ProfileProperties,
  LanguageString,
  ImageUrlOptions
} from './lib/types.js'
