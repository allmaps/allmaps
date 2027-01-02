import { Image } from '@allmaps/iiif-parser'
import { generateId } from '@allmaps/id'

import type { GeoreferencedMap } from '@allmaps/annotation'

export type LinkBaseUrls = {
  annotationsApiBaseUrl: string
  editorBaseUrl: string
  viewerBaseUrl: string
}

export async function getUrls(
  map: GeoreferencedMap,
  { annotationsApiBaseUrl, editorBaseUrl, viewerBaseUrl }: LinkBaseUrls
) {
  const mapId = map.id
  const imageUri = map.resource.id
  const imageId = await generateId(imageUri)

  const annotationUrl = `${annotationsApiBaseUrl.replace(/\/$/, '')}/images/${imageId}`

  return {
    annotation: annotationUrl,
    viewer: `${viewerBaseUrl.replace(/\/$/, '')}/?url=${encodeURIComponent(
      annotationUrl
    )}&map=${mapId}`,
    editor: `${editorBaseUrl.replace(/\/$/, '')}/mask?url=${encodeURIComponent(Image.getInfoUrl(imageUri))}`
  }
}
