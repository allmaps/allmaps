import type { GeoreferencedMap, PartOfItem } from '@allmaps/annotation'
import type { LanguageString } from '@allmaps/iiif-parser'

export type Organization = {
  label: LanguageString
  url?: string
}

export type OrganizationSummary = {
  organization: Organization
  otherOrganizationCount?: number
}

export type MapsByManifest = {
  manifest: PartOfItem
  mapsByCanvas: MapsByCanvas[]
}

export type MapsByCanvas = {
  canvas: PartOfItem
  mapsByImage: MapsByImage[]
}

export type MapsByImage = {
  resource: GeoreferencedMap['resource']
  maps: GeoreferencedMap[]
  invalidAnnotations?: InvalidGeoreferenceAnnotation[]
}

export type InvalidGeoreferenceAnnotation = {
  id: string
  annotationId?: string
  resource?: GeoreferencedMap['resource']
  canvas?: PartOfItem
  manifest?: PartOfItem
  message: string
}

export type MapsHierarchy = {
  mapsByManifest?: MapsByManifest[]
  mapsByCanvas?: MapsByCanvas[]
  mapsByImage?: MapsByImage[]
}
