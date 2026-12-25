import type { ApiMap } from '@allmaps/api-shared/types'

export type TileMetadata = {
  imageMapCount?: number
  manifestMapCount?: number
  organizationId?: string
  hasAnalysisIssues?: boolean
  hasThumbnail: boolean
  prominentColor?: string
}

// Preserve explicit false values and leave unavailable fields out of the MVT.
export function copyTileMetadata(properties: Record<string, unknown>) {
  const { organizationId, hasAnalysisIssues } = properties
  return {
    ...(typeof properties.imageMapCount === 'number' && {
      imageMapCount: properties.imageMapCount
    }),
    ...(typeof properties.manifestMapCount === 'number' && {
      manifestMapCount: properties.manifestMapCount
    }),
    ...(typeof organizationId === 'string' && { organizationId }),
    ...(typeof hasAnalysisIssues === 'boolean' && { hasAnalysisIssues })
  }
}

export function tileMetadata(map: ApiMap): TileMetadata {
  const { analysis, image, prominentColors } = map._allmaps ?? {}
  const color = prominentColors?.[0]
  return {
    hasAnalysisIssues: analysis
      ? analysis.warnings.length > 0 || analysis.errors.length > 0
      : undefined,
    hasThumbnail: Boolean(image?.thumbnail?.length),
    prominentColor: color
      ? '#' +
        color.rgb
          .map((channel) => channel.toString(16).padStart(2, '0'))
          .join('')
      : undefined
  }
}
