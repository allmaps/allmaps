import type { Pagination } from './shared/pagination.js'

import type { Polygon } from 'geojson'

import type { GeoreferencedMap } from '@allmaps/annotation'
import type { LanguageString } from '@allmaps/iiif-parser'

import type { DbMap } from '@allmaps/db'
import type { UserRole } from './shared/limits.js'
import type { OrganizationPlan } from './shared/tiers.js'

export type { OrganizationPlan } from './shared/tiers.js'

export type IntersectsWith = [number, number] | [number, number, number, number]
export type ContainedBy = [number, number, number, number]
export type OrganizationLocation = {
  type: 'Point'
  coordinates: [number, number]
}

export type OrganizationsQueryParams = {
  limit: number
  domain: string
  organizationIds: string[]
  organizationSlugs: string[]
  plans: OrganizationPlan[]
  displayCollections: boolean
}

export type MapsQueryParams = {
  pagination: Pagination
  mapId: string
  imageId: string
  manifestId: string
  canvasId: string
  version: string
  imageServiceDomain: string
  manifestDomain: string
  imageChecksum: string
  checksum: string
  organizationSlug: string
  organizationAssociation: 'any' | 'image' | 'canvas' | 'manifest'
  intersectsWith: IntersectsWith
  containedBy: ContainedBy
  limit: number
  randomMapId: string
  randomMapIdOp: 'gt' | 'lte'
  minScale: number
  maxScale: number
  minArea: number
  maxArea: number
  modifiedAfter: Date
  modifiedBefore: Date
  userRole: UserRole
}

export type MapsQueryUrlParams = {
  key?: string
  limit: string
  imageservicedomain: string
  manifestdomain: string
  intersects: string
  containedby: string
  minscale: string
  maxscale: string
  minarea: string
  maxarea: string
  modifiedafter: string
  modifiedbefore: string
}

export type ExtParams = {
  ext?: string
}

export type ResponseFormat = 'map' | 'annotation' | 'geojson'

export type ResponseOptions = {
  excludeArchived?: boolean
  format: ResponseFormat
  expectIiifResource?: boolean
  expectRows: boolean
  singular: boolean
  resultScope: 'bounded' | 'complete'
  id?: string
}

export type Callback<T> = (err?: Error | null, result?: T) => void

export type ProminentColor = { rgb: [number, number, number]; share: number }

export type ThumbnailMetadata = {
  sizes: { size: number; width: number; height: number }[]
}

// Row type returned by Drizzle queries

type AnalysisFindingCode = { type: 'info' | 'warning' | 'error'; code: string }
type AnalysisDistortion = { log2sigma?: number; angularDegrees?: number }
export type MapAnalysis = {
  summary: {
    possibleIssue: boolean
    shearDegrees?: { x: number; y: number }
    findings: AnalysisFindingCode[]
  }
  findings: (AnalysisFindingCode & {
    message: string
    resourcePoint?: [number, number]
    geoPoint?: [number, number]
    gcpIndex?: number
    maskPointIndex?: number
    distortion?: AnalysisDistortion
  })[]
  meanDistortion?: AnalysisDistortion
}

export type DbRow = {
  analysis?: MapAnalysis['summary'] | null
  map: DbMap
  geoMask: Polygon
  prominentColors?: ProminentColor[] | null
  image: {
    id: string
    uri: string
    embedded: boolean
    thumbnails?: ThumbnailMetadata | null
    organizationUrl: {
      url: string
      organization: {
        id: string
        name: string
        homepage: string | null
        slug: string
        plan: string | null
      } | null
    } | null
    canvases: {
      id: string
      uri: string
      label: LanguageString | null
      manifests: {
        id: string
        uri: string
        label: LanguageString | null
      }[]
    }[]
  } | null
  checksum: string
  imageChecksum: string
  createdAt: Date
  updatedAt: Date
  year?: number | null
  scale: number | null
  area: number | null
}

// Output types

export type ApiMap = GeoreferencedMap & {
  geoMask?: Polygon
  _allmaps?: {
    analysis?: MapAnalysis['summary']
    prominentColors?: ProminentColor[]
    id: string
    version: string
    image:
      | {
          id: string
          version: string
          thumbnail?: {
            id: string
            type: 'Image'
            format: 'image/webp'
            width: number
            height: number
          }[]
          canvases: {
            id: string
            manifests: {
              id: string
            }[]
          }[]
        }
      | undefined
    year?: number
    scale?: number
    area?: number
  }
}
