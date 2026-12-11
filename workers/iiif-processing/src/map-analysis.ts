import { Analyzer } from '@allmaps/analyze'
import {
  dbMapToDbMap3,
  toGeoreferencedMapTransformation
} from '@allmaps/api-shared'
import {
  getProjectionsByDbId,
  getProjectionByDbId
} from '@allmaps/api-shared/projections'
import type { MapAnalysis } from '@allmaps/api-shared/types'
import type { DbMap, DbMap3 } from '@allmaps/db'

const projections = getProjectionsByDbId()
const degrees = (radians: number) => (radians * 180) / Math.PI

export function analyzeMap(stored: DbMap): MapAnalysis {
  const map: DbMap3 = dbMapToDbMap3(stored)
  const input = {
    type: 'GeoreferencedMap' as const,
    id: map.id,
    resource: { ...map.resource, id: map.resource.uri },
    // Match Editor's numbering, including incomplete and unindexed points.
    gcps: Object.values(map.gcps).sort(
      (gcpA, gcpB) => (gcpA.index ?? 0) - (gcpB.index ?? 0)
    ),
    resourceMask: map.resourceMask,
    transformation: toGeoreferencedMapTransformation(map.transformation),
    resourceCrs:
      map.resourceCrs && getProjectionByDbId(projections, map.resourceCrs.id)
  }
  const analyzer = new Analyzer(input)
  const { info, warnings, errors } = analyzer.analyze()
  const findings = [...errors, ...warnings, ...info].map((item) => {
    const value = item.distortionValue
    const distortion =
      value !== undefined && Number.isFinite(value)
        ? item.code === 'log2sigmadistortiontoohigh'
          ? { log2sigma: value }
          : { angularDegrees: degrees(value) }
        : undefined
    const {
      type,
      code,
      message,
      resourcePoint,
      geoPoint,
      gcpIndex,
      maskPointIndex
    } = item
    return {
      type,
      code,
      message,
      resourcePoint,
      geoPoint,
      gcpIndex,
      maskPointIndex,
      distortion
    }
  })
  const summary = {
    warnings: [...new Set(warnings.map(({ code }) => code))],
    errors: [...new Set(errors.map(({ code }) => code))]
  }
  // Invalid fits can still produce actionable findings even when measurements fail.
  let shearDegrees: MapAnalysis['shearDegrees']
  try {
    const shear = analyzer.getMeasures()?.polynomial1Measures.shears
    if (shear?.every(Number.isFinite))
      shearDegrees = { x: degrees(shear[0]), y: degrees(shear[1]) }
  } catch {
    /* No measurable affine fit. */
  }
  let meanDistortion: MapAnalysis['meanDistortion']
  try {
    const means = analyzer.getDistortions()?.meanDistortions
    const area = means?.get('log2sigma'),
      angular = means?.get('twoOmega')
    if (area !== undefined && Number.isFinite(area))
      meanDistortion = { log2sigma: area }
    if (angular !== undefined && Number.isFinite(angular))
      meanDistortion = { ...meanDistortion, angularDegrees: degrees(angular) }
  } catch {
    /* No measurable triangulation. */
  }
  return { summary, findings, shearDegrees, meanDistortion }
}
