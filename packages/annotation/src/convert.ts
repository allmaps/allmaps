import { parseAnnotation } from './parser.js'
import { generateAnnotation } from './generator.js'

import { hasObjectSource, isGeoreferencedMap2 } from './guards.js'

import type {
  Annotation,
  AnnotationPage,
  AnnotationAllVersions,
  AnnotationPageAllVersions,
  GeoreferencedMap2,
  GeoreferencedMaps2,
  GeoreferencedMapAllVersions,
  GeoreferencedMapsAllVersions
} from './types.js'

export function toAnnotation(annotation: AnnotationAllVersions): Annotation {
  if (hasObjectSource(annotation)) {
    return annotation
  } else {
    const convertedAnnotation = generateAnnotation(parseAnnotation(annotation))

    if ('items' in convertedAnnotation) {
      return convertedAnnotation.items[0]
    } else {
      return convertedAnnotation
    }
  }
}

export function toAnnotationPage(
  annotationPage: AnnotationPageAllVersions
): AnnotationPage {
  return {
    ...annotationPage,
    items: annotationPage.items.map(toAnnotation)
  }
}

export function toGeoreferencedMap2(
  georeferencedMap: GeoreferencedMapAllVersions
): GeoreferencedMap2 {
  if (isGeoreferencedMap2(georeferencedMap)) {
    return georeferencedMap
  } else {
    const convertedMap = parseAnnotation(generateAnnotation(georeferencedMap))
    return convertedMap[0]
  }
}

export function toGeoreferencedMaps2(
  georeferencedMap: GeoreferencedMapsAllVersions
): GeoreferencedMaps2 {
  return georeferencedMap.map(toGeoreferencedMap2)
}
