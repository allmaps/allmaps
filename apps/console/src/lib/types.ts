import type { StatisticsPeriod } from './statistics-periods.js'
import type { OrganizationPlan } from '$lib/organization-plans.js'

export type Organization = {
  id: string
  name: string
  slug: string
  logo?: string | null
  homepage?: string | null
  location?: {
    type: 'Point'
    coordinates: [number, number]
  } | null
  createdAt: string
  domains: string[]
  plan: OrganizationPlan | null
  displayCollections: boolean
  users?: {
    role: string
    createdAt: string
    user: {
      id: string
      name: string
      email: string
    }
  }[]
}

export type ConsoleUser = {
  isAnonymous?: boolean | null
  id: string
  name?: string | null
  slug?: string | null
  email?: string | null
  image?: string | null
  banned?: boolean | null
  role?: string | null
  createdAt?: string | Date
  updatedAt?: string | Date
  emailVerified?: boolean | null
  organizations?: {
    userRole: string
    createdAt?: string
    organization: {
      id: string
      slug: string
      name: string
      plan?: OrganizationPlan | null
      logo?: string | null
      createdAt?: string
    }
  }[]
}

export type ConsoleSessionData = {
  user?: ConsoleUser
  session?: {
    id: string
    expiresAt?: string | Date
    impersonatedBy?: string | null
  }
} | null

export type LanguageString = {
  [language: string]: (string | number | boolean)[]
}

export type ListItem = {
  listId: string
  mapId: string | null
  mapImageId: string | null
  mapChecksum: string | null
  mapVersion: number | null
  imageId: string | null
  canvasId: string | null
  manifestId: string | null
  createdAt: string | null
  canvasLabel: LanguageString | null
  manifestLabel: LanguageString | null
}

export type ListSummary = {
  id: string
  name: string
  deletable: boolean
  label: string | null
  createdAt: string
}

export type ListDetail = ListSummary & {
  items: ListItem[]
}

export type StatisticsScope = Pick<Organization, 'id' | 'name'>

export type Statistics = {
  firstDay: string
  images: number
  maps: number
  manifests: number
  imagesWithoutManifest: number
  georeferencedImages: number
  georeferencedPercentage: number | null
  measuredAt: string
  ungeoreferencedImages: number
  source: 'daily'
}

export type MapTrend = {
  mapsAdded: number
  averageAddedPerDay: number | null
  kind: 'totals' | 'additions'
  points: { day: string; maps: number }[]
}

export type StatisticsHistory = {
  period?: StatisticsPeriod
  grouping?: string
  view?: 'period' | 'cumulative'
  from: string
  through: string
  interval: 'day' | 'week' | 'month' | 'year'
  activityBasis: 'earliest-retained-records'
  periods: {
    period: string
    imagesAdded: number
    mapsAdded: number
    manifestsAdded: number
    imagesFirstGeoreferenced: number
    images: number | null
    maps: number | null
    manifests: number | null
    imagesWithoutManifest: number | null
    georeferencedImages: number | null
    ungeoreferencedImages: number | null
    stockDay: string | null
    measuredAt: string | null
    georeferencedPercentage: number | null
    availableDays: number
  }[]
}

export type StatisticsOrganizations = {
  measuredAt: string
  organizations: {
    id: string | null
    name: string
    plan: OrganizationPlan | null
    images: number
    maps: number
    georeferencedImages: number
  }[]
}
