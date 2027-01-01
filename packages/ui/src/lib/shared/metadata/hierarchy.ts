import type { GeoreferencedMap, PartOfItem } from '@allmaps/annotation'
import {
  findCanvases,
  findManifests,
  getCanonicalCanvas,
  getCanonicalManifest
} from './iiif.js'
import type {
  InvalidGeoreferenceAnnotation,
  MapsByImage,
  MapsHierarchy
} from './types.js'

type Images = Map<string, Required<MapsByImage>>
type Canvases = Map<string, { canvas: PartOfItem; images: Images }>

function groupCanvases(canvases: Canvases) {
  return [...canvases.values()].map(({ canvas, images }) => ({
    canvas,
    mapsByImage: [...images.values()]
  }))
}

/** Group maps and annotation errors under their closest known IIIF parents. */
export function getMapsHierarchy(
  maps: GeoreferencedMap[],
  invalidAnnotations: InvalidGeoreferenceAnnotation[] = []
): MapsHierarchy {
  const manifests = new Map<
    string,
    { manifest: PartOfItem; canvases: Canvases }
  >()
  const standaloneCanvases: Canvases = new Map()
  const standaloneImages: Images = new Map()

  function imageGroup(
    resource: GeoreferencedMap['resource'],
    canvas?: PartOfItem,
    manifest?: PartOfItem
  ) {
    let images = standaloneImages
    if (canvas) {
      let canvases = standaloneCanvases
      if (manifest) {
        let group = manifests.get(manifest.id)
        if (!group) {
          group = { manifest, canvases: new Map() }
          manifests.set(manifest.id, group)
        }
        canvases = group.canvases
      }

      let group = canvases.get(canvas.id)
      if (!group) {
        group = { canvas, images: new Map() }
        canvases.set(canvas.id, group)
      }
      images = group.images
    }

    let image = images.get(resource.id)
    if (!image) {
      image = { resource, maps: [], invalidAnnotations: [] }
      images.set(resource.id, image)
    }
    return image
  }

  for (const map of maps) {
    const canvas = getCanonicalCanvas(map)
    const manifest = canvas && getCanonicalManifest(map)
    imageGroup(map.resource, canvas, manifest).maps.push(map)
  }

  for (const annotation of invalidAnnotations) {
    const { resource } = annotation
    if (!resource) continue

    const canvas = annotation.canvas ?? findCanvases(resource.partOf ?? [])[0]
    const manifest =
      annotation.manifest ??
      findManifests(canvas?.partOf ?? [])[0] ??
      findManifests(resource.partOf ?? [])[0]
    imageGroup(resource, canvas, manifest).invalidAnnotations.push(annotation)
  }

  const result: MapsHierarchy = {}
  if (manifests.size) {
    result.mapsByManifest = [...manifests.values()].map(
      ({ manifest, canvases }) => ({
        manifest,
        mapsByCanvas: groupCanvases(canvases)
      })
    )
  }
  if (standaloneCanvases.size) {
    result.mapsByCanvas = groupCanvases(standaloneCanvases)
  }
  if (standaloneImages.size) {
    result.mapsByImage = [...standaloneImages.values()]
  }
  return result
}
