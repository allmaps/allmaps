import { z } from 'zod'

import {
  CanvasSchema,
  Image1Schema,
  Image2Schema,
  Image3Schema,
  ImageSchema
} from '../schemas/iiif.js'
import {
  Image1ContextString,
  Image1ContextStringIncorrect,
  image1ProfileUriRegex
} from '../schemas/image.1.js'
import {
  Image2ContextString,
  image2ProfileUriRegex
} from '../schemas/image.2.js'
import { ImageServiceSchema } from '../schemas/image-service.js'
import { ImageResource2Schema } from '../schemas/presentation.2.js'
import { AnnotationImageBody3Schema } from '../schemas/presentation.3.js'

import { getTileZoomLevels, getTileImageRequest } from '../lib/tiles.js'
import { getImageRequest } from '../lib/image-requests.js'
import {
  getProfileProperties,
  getMajorIiifVersionFromImageService,
  getSupportedFormats
} from '../lib/profile.js'

import type { SizeObject, ImageRequest, TileZoomLevel } from '@allmaps/types'
import type {
  Fit,
  MajorVersion,
  Tileset,
  ConstructorOptions,
  ParseOptions,
  ImageUrlOptions
} from '../lib/types.js'

type ImageServiceType = z.infer<typeof ImageServiceSchema>
type CanvasType = z.infer<typeof CanvasSchema>
type ImageType = z.infer<typeof ImageSchema>
type EmbeddedImageType =
  | z.infer<typeof AnnotationImageBody3Schema>
  | z.infer<typeof ImageResource2Schema>

const ImageTypeString = 'image' as const

type ImageConstructorOptions = {
  parsedCanvas?: CanvasType
}

function withImageIdentifier(
  uri: string,
  transform: (value: string) => string
) {
  // Preserve encoded identifiers and signed parameters without reserializing.
  const [base] = uri.split('#', 1)
  const index = base.indexOf('?')
  if (index === -1) return transform(base)
  const path = base.slice(0, index)
  const query = base.slice(index + 1)
  const identifier = /(^|&)iiif=/i.exec(query)
  if (!identifier) return transform(path) + '?' + query
  const start = identifier.index + identifier[0].length
  const next = query.indexOf('&', start)
  const end = next === -1 ? query.length : next
  return (
    path +
    '?' +
    query.slice(0, start) +
    transform(query.slice(start, end)) +
    query.slice(end)
  )
}

function getImageUrlFormat(
  supportedFormats: string[],
  options?: ImageUrlOptions
): string {
  if (options?.preferredFormats) {
    const supportedFormatSet = new Set(supportedFormats)
    const preferredFormat = options.preferredFormats.find((format) =>
      supportedFormatSet.has(format.toLowerCase())
    )

    if (preferredFormat) {
      return preferredFormat.toLowerCase()
    }
  }

  return 'jpg'
}

/**
 * Parsed IIIF Image, embedded in a Canvas
 *
 * @property embedded - Whether the Image is embedded in a Canvas
 * @property type - Resource type, equals 'image'
 * @property uri - URI of Image
 * @property majorVersion - IIIF API version of Image
 * @property supportsAnyRegionAndSize - Whether the associated Image Service supports any region and size
 * @property supportedFormats - Array of supported image formats of the associated Image Service
 * @property maxWidth - Maximum width of the associated Image Service
 * @property maxHeight - Maximum height of the associated Image Service
 * @property maxArea - Maximum area of the associated Image Service
 * @property width - Width of Image
 * @property height - Height of Image
 */
export class EmbeddedImage {
  readonly embedded: boolean = true

  uri: string
  type: typeof ImageTypeString = ImageTypeString

  maxWidth: number | undefined
  maxHeight: number | undefined
  maxArea: number | undefined

  supportsAnyRegionAndSize: boolean
  supportedFormats: string[]
  preferredFormats?: string[]

  width: number
  height: number

  #serviceUris: string[] = []

  get serviceUris(): readonly string[] {
    return [...new Set([this.uri, ...this.#serviceUris])]
  }

  majorVersion: MajorVersion

  constructor(
    parsedImage: ImageType | EmbeddedImageType,
    options?: Partial<ImageConstructorOptions>
  ) {
    const { parsedCanvas } = options || {}

    let width
    let height

    if (parsedCanvas && 'service' in parsedImage) {
      const parsedEmbeddedImage = parsedImage

      let imageService: ImageServiceType | undefined
      let majorVersion: MajorVersion | undefined

      if (Array.isArray(parsedEmbeddedImage.service)) {
        parsedEmbeddedImage.service.forEach((currentImageService) => {
          try {
            const currentMajorVersion =
              getMajorIiifVersionFromImageService(currentImageService)
            const uri =
              '@id' in currentImageService
                ? currentImageService['@id']
                : currentImageService.id
            this.#serviceUris.push(uri)
            if (!majorVersion || currentMajorVersion > majorVersion) {
              majorVersion = currentMajorVersion
              imageService = currentImageService
            }
          } catch {
            // Ignore this error, throw error later if no valid image service is found
          }
        })
      } else {
        imageService = parsedEmbeddedImage.service
      }

      if (!imageService) {
        throw new Error('Unsupported IIIF Image Service')
      }

      if ('@id' in imageService) {
        this.uri = imageService['@id']
      } else if ('id' in imageService) {
        this.uri = imageService.id
      } else {
        throw new Error('Unsupported IIIF Image Service')
      }

      if ('type' in imageService && imageService.type === 'ImageService3') {
        this.majorVersion = 3
      } else if (
        ('type' in imageService && imageService.type === 'ImageService2') ||
        ('@type' in imageService &&
          imageService['@type'] === 'ImageService2') ||
        ('@context' in imageService &&
          imageService['@context'] === Image2ContextString)
      ) {
        this.majorVersion = 2
      } else if (
        '@context' in imageService &&
        (imageService['@context'] === Image1ContextString ||
          imageService['@context'] === Image1ContextStringIncorrect)
      ) {
        this.majorVersion = 1
      } else if ('profile' in imageService) {
        let profile: string
        if (
          Array.isArray(imageService.profile) &&
          imageService.profile.length > 0
        ) {
          profile = imageService.profile[0]
        } else if (typeof imageService.profile === 'string') {
          profile = imageService.profile
        } else {
          throw new Error('Unsupported IIIF Image Service')
        }

        if (profile.match(image1ProfileUriRegex)) {
          this.majorVersion = 1
        } else if (profile.match(image2ProfileUriRegex)) {
          this.majorVersion = 2
        } else {
          this.majorVersion = 3
        }
      } else {
        throw new Error('Unsupported IIIF Image Service')
      }

      if ('profile' in imageService) {
        const profileProperties = getProfileProperties(imageService)

        this.supportsAnyRegionAndSize =
          profileProperties.supportsAnyRegionAndSize

        this.maxWidth = profileProperties.maxWidth
        this.maxHeight = profileProperties.maxHeight
        this.maxArea = profileProperties.maxArea
        this.supportedFormats = getSupportedFormats(imageService)
      } else {
        this.supportsAnyRegionAndSize = false
        this.supportedFormats = ['jpg']
      }
      if ('preferredFormats' in imageService) {
        this.preferredFormats = imageService.preferredFormats
      }

      if (imageService.width) {
        width = imageService.width
      }

      if (imageService.height) {
        height = imageService.height
      }
    } else {
      if ('@id' in parsedImage) {
        this.uri = parsedImage['@id']
      } else if ('id' in parsedImage) {
        this.uri = parsedImage.id
      } else {
        throw new Error('Unsupported IIIF Image')
      }

      if ('type' in parsedImage && parsedImage.type === 'ImageService3') {
        this.majorVersion = 3
      } else if (
        ('@type' in parsedImage && parsedImage['@type'] === 'iiif:Image') ||
        ('@context' in parsedImage &&
          parsedImage['@context'] === Image2ContextString)
      ) {
        this.majorVersion = 2
      } else if (
        '@context' in parsedImage &&
        parsedImage['@context'] === Image1ContextString
      ) {
        this.majorVersion = 1
      } else {
        throw new Error('Unsupported IIIF Image')
      }

      if ('profile' in parsedImage) {
        const profileProperties = getProfileProperties(parsedImage)

        this.supportsAnyRegionAndSize =
          profileProperties.supportsAnyRegionAndSize

        this.maxWidth = profileProperties.maxWidth
        this.maxHeight = profileProperties.maxHeight
        this.maxArea = profileProperties.maxArea
        this.supportedFormats = getSupportedFormats(parsedImage)
      } else {
        this.supportsAnyRegionAndSize = false
        this.supportedFormats = ['jpg']
      }

      if ('preferredFormats' in parsedImage) {
        this.preferredFormats = parsedImage.preferredFormats
      }
    }

    if (!width) {
      if (parsedCanvas) {
        width = parsedCanvas.width
      } else if (parsedImage.width !== undefined) {
        width = parsedImage.width
      } else {
        throw new Error('Width not present on either Canvas or Image Resource')
      }
    }

    if (!height) {
      if (parsedCanvas) {
        height = parsedCanvas.height
      } else if (parsedImage.height !== undefined) {
        height = parsedImage.height
      } else {
        throw new Error('Height not present on either Canvas or Image Resource')
      }
    }

    this.width = width
    this.height = height
  }

  /**
   * Generates a IIIF Image API URL for the requested region and size
   * @param imageRequest - Image request object containing the desired region and size of the requested image
   * @param options - Options for generating the requested image URL
   * @returns Image API URL that can be used to fetch the requested image
   */
  getImageUrl(imageRequest: ImageRequest, options?: ImageUrlOptions): string {
    const { region, size } = imageRequest

    let width
    let height

    let regionHeight
    let regionWidth

    let urlRegion: string
    if (region) {
      urlRegion = `${region.x},${region.y},${region.width},${region.height}`

      regionHeight = region.height
      regionWidth = region.width
    } else {
      urlRegion = 'full'

      regionHeight = this.height
      regionWidth = this.width
    }

    let urlSize: string
    if (size) {
      width = Math.round(size.width)
      height = Math.round(size.height)

      const widthStr = String(width)
      let heightStr = String(height)

      const aspectRatio = regionWidth / regionHeight
      const aspectRatioWidth = height * aspectRatio
      const aspectRatioHeight = aspectRatioWidth / aspectRatio

      if (this.majorVersion <= 2) {
        // In IIIF Image API 2.1 and below, use
        // "the w, syntax for images that should be scaled maintaining the aspect ratio"
        // In version 3, use "w,h if the size requested does not require upscaling"

        // See:
        // - https://iiif.io/api/image/2.1/#canonical-uri-syntax
        // - https://iiif.io/api/image/3.0/#48-canonical-uri-syntax

        // And see also:
        // - https://www.jack-reed.com/2016/10/14/rounding-strategies-used-in-iiif.html
        if (height === Math.round(aspectRatioHeight)) {
          heightStr = ''
        }
      }

      urlSize = `${widthStr},${heightStr}`
    } else {
      width = this.width
      height = this.height

      urlSize = this.majorVersion <= 2 ? 'full' : 'max'
    }

    const area = width * height

    if (this.maxWidth !== undefined) {
      if (width > this.maxWidth) {
        throw new Error(
          `Width of requested image is too large: ${width} > ${this.maxWidth}`
        )
      }
    }

    if (this.maxHeight !== undefined) {
      if (height > this.maxHeight) {
        throw new Error(
          `Height of requested image is too large: ${height} > ${this.maxHeight}`
        )
      }
    }

    if (this.maxArea !== undefined) {
      if (area > this.maxArea) {
        throw new Error(
          `Area of requested image is too large: ${area} > ${this.maxArea}`
        )
      }
    }

    const quality = this.majorVersion === 1 ? 'native' : 'default'

    const format = getImageUrlFormat(this.supportedFormats, {
      ...options,
      preferredFormats: options?.preferredFormats || this.preferredFormats
    })

    return Image.getRequestUrl(
      this.uri,
      `${urlRegion}/${urlSize}/0/${quality}.${format}`
    )
  }

  getImageRequest(
    size: SizeObject,
    mode: Fit = 'cover'
  ): ImageRequest | ImageRequest[][] {
    return getImageRequest(
      { width: this.width, height: this.height },
      size,
      mode,
      {
        supportsAnyRegionAndSize: this.supportsAnyRegionAndSize,
        maxWidth: this.maxWidth,
        maxHeight: this.maxHeight,
        maxArea: this.maxArea
      }
    )
  }
}

/**
 * Parsed IIIF Image
 * @property tileZoomLevels - Array of parsed tile zoom levels
 * @property sizes - Array of parsed sizes
 */
export class Image extends EmbeddedImage {
  source?: unknown

  tileZoomLevels: TileZoomLevel[]
  sizes?: SizeObject[]

  readonly embedded = false

  constructor(parsedImage: ImageType, options?: Partial<ConstructorOptions>) {
    super(parsedImage)

    this.source = options?.source

    const profileProperties = getProfileProperties(parsedImage)

    let tilesets: Tileset[] | undefined
    if ('tiles' in parsedImage) {
      tilesets = parsedImage.tiles
    }

    this.tileZoomLevels = getTileZoomLevels(
      { width: this.width, height: this.height },
      tilesets,
      profileProperties.supportsAnyRegionAndSize
    )

    if ('sizes' in parsedImage) {
      this.sizes = parsedImage.sizes
    }
  }

  /**
   * Returns the info.json URL for a IIIF Image Service or its information document.
   * @param uri - Image service URI
   * @returns Image information URL
   * @static
   */
  static getInfoUrl(uri: string) {
    return Image.getRequestUrl(uri, 'info.json')
  }

  /**
   * Appends a IIIF request to a service URI, including IIPImage query identifiers.
   * @param uri - Image service URI
   * @param request - Relative Image API request without a leading slash
   * @returns Image request URL
   * @static
   */
  static getRequestUrl(uri: string, request: string) {
    return withImageIdentifier(
      uri,
      (value) =>
        value.replace(/\/+$/, '').replace(/\/info\.json$/, '') + '/' + request
    )
  }

  /**
   * Removes the info.json suffix while preserving the service's query parameters.
   * @param url - Image information URL or service URI
   * @returns Image service URI
   * @static
   */
  static getServiceUrl(url: string) {
    return withImageIdentifier(url, (value) =>
      value.replace(/\/info\.json\/?$/, '')
    )
  }

  /**
   * Parses a IIIF image and returns an [Image](#new-imageparsedimage-options) containing the parsed version
   * @param iiifImage - Source data of IIIF Image
   * @param majorVersion - IIIF API version of Image. If not provided, it will be determined automatically
   * @returns Parsed IIIF Image
   * @static
   */
  static parse(iiifImage: unknown, parseOptions?: Partial<ParseOptions>) {
    const { majorVersion, keepSource } = parseOptions || {}

    let parsedImage

    if (majorVersion === 1) {
      parsedImage = Image1Schema.parse(iiifImage)
    } else if (majorVersion === 2) {
      parsedImage = Image2Schema.parse(iiifImage)
    } else if (majorVersion === 3) {
      parsedImage = Image3Schema.parse(iiifImage)
    } else {
      parsedImage = ImageSchema.parse(iiifImage)
    }

    return new Image(parsedImage, keepSource ? { source: iiifImage } : {})
  }

  // TODO: rename this to getImageRequest
  /**
   * Returns a Image request object for a tile with the requested zoom level, column, and row
   * @param zoomLevel - Desired zoom level of the requested tile
   * @param column - Column of the requested tile
   * @param row - Row of the requested tile
   * @returns Image request object that can be used to fetch the requested tile
   */
  getTileImageRequest(
    zoomLevel: TileZoomLevel,
    column: number,
    row: number
  ): ImageRequest {
    return getTileImageRequest(
      { width: this.width, height: this.height },
      zoomLevel,
      column,
      row
    )
  }

  /**
   * Returns a Image request object for the requested region and size
   * @param size - Size of the requested thumbnail
   * @param mode - Desired fit mode of the requested thumbnail
   * @returns Image request object that can be used to fetch the requested thumbnail
   */
  getImageRequest(
    size: SizeObject,
    mode: Fit = 'cover'
  ): ImageRequest | ImageRequest[][] {
    return getImageRequest(
      { width: this.width, height: this.height },
      size,
      mode,
      {
        supportsAnyRegionAndSize: this.supportsAnyRegionAndSize,
        sizes: this.sizes,
        tileZoomLevels: this.tileZoomLevels,
        maxWidth: this.maxWidth,
        maxHeight: this.maxHeight,
        maxArea: this.maxArea
      }
    )
  }
}
