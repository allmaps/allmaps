import { DistortionMeasure } from '@allmaps/transform'
import {
  HelmertMeasures,
  Polynomial1Measures
} from '@allmaps/transform/shared/types'
import { Point } from '@allmaps/types'

/**
 * Proto version of GeoreferencedMap
 */
export type ProtoGeoreferencedMap = {
  gcps?: { resource?: Point; geo?: Point }[]
  resourceMask?: Point[]
}

/**
 * Analysis options
 */
export type AnalysisOptions = {
  codes: string[]
  maxRmseDiameterFraction: number
  maxShear: number
  maxLog2sigma: number
  minLog2sigma: number
  maxTwoOmega: number
  ransacThresholdFactor: number
  ransacStopProbability: number
  ransacMaxNbIterations: number
}

/**
 * Analysis item
 */
export type AnalysisItem = {
  mapId?: string
  code: string
  type: AnalysisItemType
  resourcePoint?: Point
  geoPoint?: Point
  gcpIndex?: number
  maskPointIndex?: number
  message: string
  distortionValue?: number
  originalMessage?: unknown
}

/**
 * Analysis
 */
export type Analysis = {
  info: AnalysisItem[]
  warnings: AnalysisItem[]
  errors: AnalysisItem[]
}

export type AnalysisItemType = 'info' | 'warning' | 'error'

export type InfoCode =
  'maskclosed' | 'maskequalsfullmask' | 'gcpresourcepointismaskpoint'
export type WarningCode =
  | 'maskmissing'
  | 'gcpoutsidemask'
  | 'gcpoutlier'
  | 'maskpointoutsidefullmask'
  | 'destinationrmsetoohigh'
  | 'destinationhelmertrmsetoohigh'
  | 'polynomial1sheartoohigh'
  | 'destinationpolynomial1rmsetoohigh'
  | 'log2sigmadistortiontoohigh'
  | 'twoomegadistortiontoohigh'
  | 'triangulationfoldsover'
export type ErrorCode =
  | 'constructinggeoreferencedmapfailed'
  | 'constructingtriangulatedwarpedmapfailed'
  | 'constructingwarpedmapfailed'
  | 'gcpincompleteresource'
  | 'gcpincompletegeo'
  | 'gcpsnotlinearlyindependent'
  | 'gcpsmissing'
  | 'gcpsamountlessthen2'
  | 'gcpsamountlessthen3'
  | 'gcpresourcerepeatedpoint'
  | 'gcpgeorepeatedpoint'
  | 'masknotring'
  | 'maskrepeatedpoint'
  | 'maskselfintersection'

/**
 * Measures
 */
export type Measures = {
  mapId?: string

  resourceMaskBboxDiameter: number
  geoMaskBboxDiameter: number
  projectedGeoMaskBboxDiameter: number

  destinationRmse: number
  destinationErrors: number[]
  resourceErrors: number[]
  resourceRelativeErrors: number[]

  destinationHelmertRmse: number
  helmertMeasures: HelmertMeasures

  destinationPolynomial1Rmse: number
  polynomial1Measures: Polynomial1Measures
}

/**
 * Distortions
 */
export type Distortions = {
  mapId: string
  meanDistortions: Map<DistortionMeasure, number>
}
