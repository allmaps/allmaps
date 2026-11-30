import { t } from 'elysia'

export const intersectsDescription =
  'Filter by a point (latitude, longitude) or a bounding box (south, west, north, east). Use comma-separated values or repeat the parameter.'

export const containedByDescription =
  'Filter to footprints contained within a bounding box (south, west, north, east). Use comma-separated values or repeat the parameter.'

export const mapFiltersDescription =
  'Filter by location, source domain, scale, area, or modification date.'

export const mapSortDescription =
  'Results are ordered by most recently updated by default and by descending scale for spatial searches.'

export const mapsQuerySchema = t.Object({
  limit: t.Optional(
    t.Number({
      description:
        'Maximum number of results. The server caps the limit based on your access.',
      examples: [10]
    })
  ),
  imageServiceDomain: t.Optional(
    t.String({ description: 'Exact hostname of the IIIF Image Service.' })
  ),
  manifestDomain: t.Optional(
    t.String({ description: 'Exact hostname of a linked IIIF Manifest.' })
  ),
  intersects: t.Optional(
    t.Union([t.String(), t.Array(t.String())], {
      description: intersectsDescription,
      examples: ['52.01,4.36']
    })
  ),
  containedBy: t.Optional(
    t.Union([t.String(), t.Array(t.String())], {
      description: containedByDescription,
      examples: ['51.98,4.30,52.05,4.42']
    })
  ),
  minScale: t.Optional(
    t.Number({
      description:
        'Include maps with a scale greater than this value, in pixels per meter.'
    })
  ),
  maxScale: t.Optional(
    t.Number({
      description:
        'Include maps with a scale less than this value, in pixels per meter.'
    })
  ),
  minArea: t.Optional(
    t.Number({
      description:
        'Include maps with a footprint area greater than this value, in square meters.'
    })
  ),
  maxArea: t.Optional(
    t.Number({
      description:
        'Include maps with a footprint area less than this value, in square meters.'
    })
  ),
  modifiedAfter: t.Optional(
    t.String({
      description:
        'Updated on or after this UTC date or timestamp. A date starts at midnight UTC.'
    })
  ),
  modifiedBefore: t.Optional(
    t.String({
      description:
        'Updated on or before this UTC date or timestamp. A date includes the whole UTC day.'
    })
  )
})
