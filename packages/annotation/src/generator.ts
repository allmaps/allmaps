import {
  GeoreferencedMap1Schema,
  GeoreferencedMap2Schema,
  GeoreferencedMaps1Schema,
  GeoreferencedMaps2Schema
} from './schemas/georeferenced-map.js'

import {
  isGeoreferencedMapsBeforeParse,
  isGeoreferencedMap2BeforeParse
} from './before-parse.js'
import {
  AnnotationMetadataSchema,
  annotationMetadataContextUrl
} from './schemas/shared.js'
import { isGeoreferencedMap2 } from './guards.js'

import type {
  GeoreferencedMapAllVersions,
  GeoreferencedMapsAllVersions,
  ResourceMask,
  GCP,
  Annotation,
  AnnotationPage,
  AnnotationMetadata,
  SvgSelector,
  Target,
  Source,
  PartOf,
  ImageService,
  Projection,
  Provider
} from './types.js'

function generateSvgSelector(
  georeferencedMap: GeoreferencedMapAllVersions
): SvgSelector {
  let width: number | undefined
  let height: number | undefined
  let resourceMask: ResourceMask

  if (isGeoreferencedMap2(georeferencedMap)) {
    width = georeferencedMap.resource.width
    height = georeferencedMap.resource.height
    resourceMask = georeferencedMap.resourceMask
  } else {
    width = georeferencedMap.image.width
    height = georeferencedMap.image.height
    resourceMask = georeferencedMap.pixelMask
  }

  let svg = `<svg>`
  if (width && height) {
    svg = `<svg width="${width}" height="${height}">`
  }

  return {
    type: 'SvgSelector',
    value: `${svg}<polygon points="${resourceMask
      .map((point) => point.join(','))
      .join(' ')}" /></svg>`
  }
}

function generateSource(georeferencedMap: GeoreferencedMapAllVersions): Source {
  let id: string
  let type: ImageService

  let width: number | undefined
  let height: number | undefined

  let partOf: PartOf | undefined
  let provider: Provider | undefined

  if (isGeoreferencedMap2(georeferencedMap)) {
    if (georeferencedMap.resource.type === 'Canvas') {
      // TODO: Don't know why TypeScript complains if I don't do this
      const source: Source = {
        id: georeferencedMap.resource.id,
        type: georeferencedMap.resource.type,
        height: georeferencedMap.resource.height,
        width: georeferencedMap.resource.width,
        partOf: georeferencedMap.resource.partOf,
        provider: georeferencedMap.resource.provider
      }

      return source
    } else {
      id = georeferencedMap.resource.id
      type = georeferencedMap.resource.type
      width = georeferencedMap.resource.width
      height = georeferencedMap.resource.height
      partOf = georeferencedMap.resource.partOf
      provider = georeferencedMap.resource.provider
    }
  } else {
    id = georeferencedMap.image.uri
    type = georeferencedMap.image.type
    width = georeferencedMap.image.width
    height = georeferencedMap.image.height
  }

  return {
    id,
    type,
    height,
    width,
    partOf,
    provider
  }
}

function generateDates(georeferencedMap: GeoreferencedMapAllVersions) {
  if (isGeoreferencedMap2(georeferencedMap)) {
    return {
      created: georeferencedMap.created,
      modified: georeferencedMap.modified
    }
  }
}

function generateContext(hasMetadata: boolean) {
  return [
    ...(hasMetadata ? [annotationMetadataContextUrl] : []),
    'http://iiif.io/api/extension/georef/1/context.json',
    'http://iiif.io/api/presentation/3/context.json'
  ]
}

function generateFeature(gcp: GCP) {
  let resourceCoords: [number, number]
  let geoCoords: [number, number]

  if ('resource' in gcp) {
    resourceCoords = gcp.resource
    geoCoords = gcp.geo
  } else {
    resourceCoords = gcp.image
    geoCoords = gcp.world
  }

  return {
    type: 'Feature' as const,
    properties: {
      resourceCoords
    },
    geometry: {
      type: 'Point' as const,
      coordinates: geoCoords
    }
  }
}

function generateGeoreferenceAnnotation(
  georeferencedMap: GeoreferencedMapAllVersions,
  metadata?: AnnotationMetadata
): Annotation {
  const hasMetadata = Object.values(metadata ?? {}).some(
    (value) => value !== undefined
  )
  const target: Target = {
    type: 'SpecificResource' as const,
    source: generateSource(georeferencedMap),
    selector: generateSvgSelector(georeferencedMap)
  }

  let resourceCrs: Projection | undefined
  if ('resourceCrs' in georeferencedMap) {
    resourceCrs = georeferencedMap.resourceCrs
  }

  const body = {
    type: 'FeatureCollection' as const,
    transformation: georeferencedMap.transformation,
    resourceCrs,
    features: georeferencedMap.gcps.map((gcp) => generateFeature(gcp))
  }

  return {
    id: georeferencedMap.id,
    type: 'Annotation',
    '@context': generateContext(hasMetadata),
    ...(hasMetadata && metadata),
    ...generateDates(georeferencedMap),
    motivation: 'georeferencing' as const,
    target,
    body
  }
}

/**
 * Generates a Georeference Annotation from a single Georeferenced Map or
 * an Annotation Page containing multiple Georeference Annotations from an array of Georeferenced Maps.
 * @param mapOrMaps - Single Georeferenced Map, or an array of Georeferenced Maps
 * @param options - Set `allmaps` to include the map’s available Allmaps extension fields.
 * @returns Georeference Annotation or Annotation Page
 * @example
 * ```js
 * import fs from 'fs'
 * import { generateAnnotation } from '@allmaps/annotation'
 *
 * const map = JSON.parse(fs.readFileSync('./examples/map.example.json'))
 * const annotation = generateAnnotation(map)
 * ```
 */
export function generateAnnotation(
  mapOrMaps: unknown,
  options: { allmaps?: boolean } = {}
): Annotation | AnnotationPage {
  if (isGeoreferencedMapsBeforeParse(mapOrMaps)) {
    // Seperate .parse for different versions for better Zod errors
    let parsedGeoreferencedMaps: GeoreferencedMapsAllVersions
    if (isGeoreferencedMap2BeforeParse(mapOrMaps[0])) {
      parsedGeoreferencedMaps = GeoreferencedMaps2Schema.parse(mapOrMaps)
    } else {
      parsedGeoreferencedMaps = GeoreferencedMaps1Schema.parse(mapOrMaps)
    }

    const metadata = options.allmaps
      ? AnnotationMetadataSchema.array().parse(mapOrMaps)
      : undefined
    const annotations = parsedGeoreferencedMaps.map((map, index) =>
      generateGeoreferenceAnnotation(map, metadata?.[index])
    )

    return {
      type: 'AnnotationPage',
      '@context': 'http://www.w3.org/ns/anno.jsonld',
      items: annotations
    }
  } else {
    // Seperate .parse for different versions for better Zod errors
    let parsedGeoreferencedMap: GeoreferencedMapAllVersions
    if (isGeoreferencedMap2BeforeParse(mapOrMaps)) {
      parsedGeoreferencedMap = GeoreferencedMap2Schema.parse(mapOrMaps)
    } else {
      parsedGeoreferencedMap = GeoreferencedMap1Schema.parse(mapOrMaps)
    }

    return generateGeoreferenceAnnotation(
      parsedGeoreferencedMap,
      options.allmaps ? AnnotationMetadataSchema.parse(mapOrMaps) : undefined
    )
  }
}
