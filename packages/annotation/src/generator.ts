import {
  GeoreferencedMap1Schema,
  GeoreferencedMap2Schema,
  GeoreferencedMap2ResourceSchema
} from './schemas/georeferenced-map.js'

import {
  isGeoreferencedMapsBeforeParse,
  isGeoreferencedMap2BeforeParse
} from './before-parse.js'
import {
  AnnotationMetadataSchema,
  resourceLinks,
  annotationMetadataContextUrl
} from './schemas/shared.js'
import type { LinkedResource } from './schemas/shared.js'
import { isGeoreferencedMap2 } from './guards.js'

import type {
  GeoreferencedMapAllVersions,
  ResourceMask,
  GCP,
  Annotation,
  AnnotationPage,
  AnnotationMetadata,
  SvgSelector,
  Target,
  Source,
  Projection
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

function generateSource(map: GeoreferencedMapAllVersions) {
  // The target schema splits this same resource shape by Canvas vs. image service.
  if (isGeoreferencedMap2(map))
    return map.resource as Extract<Source, { id: string }>
  return {
    id: map.image.uri,
    type: map.image.type,
    width: map.image.width,
    height: map.image.height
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

const Map1WithAllmapsSchema = GeoreferencedMap1Schema.extend(
  AnnotationMetadataSchema.shape
)
const Map2WithAllmapsSchema = GeoreferencedMap2Schema.extend({
  ...AnnotationMetadataSchema.shape,
  resource: GeoreferencedMap2ResourceSchema.extend(resourceLinks)
})

function hasVersionedLink(resource: LinkedResource): boolean {
  return !!(
    resource.seeAlso?.some((link) => link.hasVersion) ||
    resource.partOf?.some(hasVersionedLink)
  )
}

function generateGeoreferenceAnnotation(
  georeferencedMap: GeoreferencedMapAllVersions & AnnotationMetadata
): Annotation {
  const { hasVersion, allmapsAnalysis } = georeferencedMap
  const source = generateSource(georeferencedMap)
  const target: Target = {
    type: 'SpecificResource',
    source,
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
    ...(allmapsAnalysis && { allmapsAnalysis }),
    features: georeferencedMap.gcps.map((gcp) => generateFeature(gcp))
  }

  return {
    id: georeferencedMap.id,
    type: 'Annotation',
    '@context': generateContext(
      !!(hasVersion || allmapsAnalysis || hasVersionedLink(source))
    ),
    ...(hasVersion && { hasVersion }),
    ...generateDates(georeferencedMap),
    motivation: 'georeferencing' as const,
    target,
    body
  }
}

/** Wraps generated annotations in an Annotation Page. */
export function generateAnnotationPage(items: Annotation[]): AnnotationPage {
  return {
    type: 'AnnotationPage',
    '@context': 'http://www.w3.org/ns/anno.jsonld',
    items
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
    const schema = schemaForMap(mapOrMaps[0], options.allmaps)
    return generateAnnotationPage(
      schema.array().parse(mapOrMaps).map(generateGeoreferenceAnnotation)
    )
  }
  return generateSingleAnnotation(mapOrMaps, options)
}

/** Generates one Georeference Annotation from a single Georeferenced Map. */
export function generateSingleAnnotation(
  map: unknown,
  options: { allmaps?: boolean } = {}
): Annotation {
  return generateGeoreferenceAnnotation(
    schemaForMap(map, options.allmaps).parse(map)
  )
}

function schemaForMap(map: unknown, allmaps = false) {
  if (isGeoreferencedMap2BeforeParse(map)) {
    return allmaps ? Map2WithAllmapsSchema : GeoreferencedMap2Schema
  }
  return allmaps ? Map1WithAllmapsSchema : GeoreferencedMap1Schema
}
