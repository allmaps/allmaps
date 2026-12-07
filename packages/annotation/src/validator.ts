import {
  AnnotationAllVersionsSchema,
  AnnotationPageAllVersionsSchema
} from './schemas/annotation.js'

import {
  GeoreferencedMap1Schema,
  GeoreferencedMaps1Schema,
  GeoreferencedMap2Schema,
  GeoreferencedMaps2Schema
} from './schemas/georeferenced-map.js'

import {
  toAnnotation,
  toAnnotationPage,
  toGeoreferencedMap2,
  toGeoreferencedMaps2
} from './convert.js'
import {
  isAnnotationPageBeforeParse,
  isGeoreferencedMapsBeforeParse,
  isGeoreferencedMap2BeforeParse
} from './before-parse.js'

import type {
  Annotation,
  AnnotationPage,
  GeoreferencedMap2,
  GeoreferencedMapAllVersions,
  GeoreferencedMapsAllVersions
} from './types.js'

export function validateAnnotation(
  annotation: unknown
): Annotation | AnnotationPage {
  if (isAnnotationPageBeforeParse(annotation)) {
    return toAnnotationPage(AnnotationPageAllVersionsSchema.parse(annotation))
  }
  return toAnnotation(AnnotationAllVersionsSchema.parse(annotation))
}

export function validateGeoreferencedMap(
  mapOrMaps: unknown
): GeoreferencedMap2 | GeoreferencedMap2[] {
  if (isGeoreferencedMapsBeforeParse(mapOrMaps)) {
    // Seperate .parse for different versions for better Zod errors
    let parsedGeoreferencedMaps: GeoreferencedMapsAllVersions
    if (isGeoreferencedMap2BeforeParse(mapOrMaps[0])) {
      parsedGeoreferencedMaps = GeoreferencedMaps2Schema.parse(mapOrMaps)
    } else {
      parsedGeoreferencedMaps = GeoreferencedMaps1Schema.parse(mapOrMaps)
    }

    return toGeoreferencedMaps2(parsedGeoreferencedMaps)
  } else {
    // Seperate .parse for different versions for better Zod errors
    let parsedGeoreferencedMap: GeoreferencedMapAllVersions
    if (isGeoreferencedMap2BeforeParse(mapOrMaps)) {
      parsedGeoreferencedMap = GeoreferencedMap2Schema.parse(mapOrMaps)
    } else {
      parsedGeoreferencedMap = GeoreferencedMap1Schema.parse(mapOrMaps)
    }

    return toGeoreferencedMap2(parsedGeoreferencedMap)
  }
}
