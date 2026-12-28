import { Image } from '@allmaps/iiif-parser'
import { generateAnnotation } from '@allmaps/annotation'
import { fetchJson } from '@allmaps/stdlib'

import { env } from '$env/dynamic/public'
import { getEditorUrl } from '$lib/shared/editor-url.js'
import { getCanonicalManifest } from '$lib/shared/iiif.js'

import type { GeoreferencedMap } from '@allmaps/annotation'

export type View = 'map' | 'image'

export type MapAnnotationSource = 'allmaps' | 'embedded' | 'external'

const allmapsMapPathPattern =
  /(?:^|\/)maps\/([a-zA-Z0-9]{16})(?:@[^/]+)?(?:\.json)?$/

function getImageServiceId(map: GeoreferencedMap) {
  return Image.getServiceUrl(map.resource.id).replace(/\/$/, '')
}

function isHttpUrl(value?: string) {
  if (!value) {
    return false
  }

  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export function getMapEditorUrl(map: GeoreferencedMap) {
  const manifest = getCanonicalManifest(map)
  const imageServiceId = getImageServiceId(map)
  return getEditorUrl(
    '/mask',
    manifest
      ? { url: manifest.id, image: imageServiceId }
      : { url: Image.getInfoUrl(imageServiceId) }
  )
}

export function getAllmapsAnnotationMapId(mapId?: string) {
  return mapId?.match(allmapsMapPathPattern)?.[1]
}

export function getMapAnnotationSource(
  mapId?: string,
  isEmbedded = false
): MapAnnotationSource {
  if (isEmbedded) {
    return 'embedded'
  }

  return getAllmapsAnnotationMapId(mapId) ? 'allmaps' : 'external'
}

export function getMapAnnotationUrl(mapId?: string, isEmbedded = false) {
  if (isEmbedded || !mapId) return
  if (isHttpUrl(mapId)) return mapId

  if (mapId.match(allmapsMapPathPattern)?.index === 0) {
    return new URL(mapId, env.PUBLIC_ANNOTATIONS_BASE_URL).href
  }
}

export function getEditableMapEditorUrl(
  map: GeoreferencedMap,
  isEmbedded = false
) {
  if (getMapAnnotationSource(map.id, isEmbedded) !== 'allmaps') {
    return
  }

  return getMapEditorUrl(map)
}

export function getViewMapLabel(view: View) {
  return view === 'image' ? 'View on map' : 'View image'
}

export async function copyMapAnnotation(map: GeoreferencedMap) {
  await navigator.clipboard.writeText(
    JSON.stringify(generateAnnotation(map), null, 2)
  )
}

export async function copyMapAnnotationUrl(mapId: string, isEmbedded = false) {
  const annotationUrl = getMapAnnotationUrl(mapId, isEmbedded)

  if (annotationUrl) {
    await navigator.clipboard.writeText(annotationUrl)
  }
}

export async function copyPublishedAnnotation(url: string) {
  const text = fetchJson(url).then((annotation) =>
    JSON.stringify(annotation, null, 2)
  )

  // Safari requires the clipboard write to start during the selection gesture.
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
    await navigator.clipboard.write([
      new ClipboardItem({
        'text/plain': text.then(
          (json) => new Blob([json], { type: 'text/plain' })
        )
      })
    ])
  } else {
    await navigator.clipboard.writeText(await text)
  }
}
