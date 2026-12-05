import { t, type DocumentDecoration } from 'elysia'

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
        'Updated on or after this UTC date or timestamp. Timestamps end in `Z`. A date starts at midnight UTC.'
    })
  ),
  modifiedBefore: t.Optional(
    t.String({
      description:
        'Updated on or before this UTC date or timestamp. Timestamps end in `Z`. A date ends at 23:59:59.999 UTC.'
    })
  )
})

type OpenApiParameter = NonNullable<DocumentDecoration['parameters']>[number]
type QueryParameter = Extract<OpenApiParameter, { in: string }>
type QueryDocumentation = Pick<
  QueryParameter,
  'style' | 'explode' | 'schema' | 'examples'
>

const coordinateSerialization = { style: 'form', explode: false }

const dateDocumentation: QueryDocumentation = {
  schema: {
    type: 'string',
    anyOf: [
      { type: 'string', format: 'date', title: 'Calendar date' },
      {
        type: 'string',
        format: 'date-time',
        pattern: 'Z$',
        title: 'UTC timestamp'
      }
    ]
  },
  examples: {
    date: { summary: 'Calendar date', value: '2023-06-22' },
    timestamp: { summary: 'UTC timestamp', value: '2023-06-22T12:00:00Z' }
  }
}

const mapQueryDocumentation = new Map<string, QueryDocumentation>([
  [
    'intersects',
    {
      ...coordinateSerialization,
      schema: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 4,
        not: { minItems: 3, maxItems: 3 }
      },
      examples: {
        point: { summary: 'Latitude, longitude', value: [52.01, 4.36] },
        bounds: {
          summary: 'South, west, north, east',
          value: [51.98, 4.3, 52.05, 4.42]
        }
      }
    }
  ],
  [
    'containedBy',
    {
      ...coordinateSerialization,
      schema: {
        type: 'array',
        items: { type: 'number' },
        minItems: 4,
        maxItems: 4
      },
      examples: {
        bounds: {
          summary: 'South, west, north, east',
          value: [51.98, 4.3, 52.05, 4.42]
        }
      }
    }
  ],
  ['modifiedAfter', dateDocumentation],
  ['modifiedBefore', dateDocumentation]
])

type OpenApiDocument = {
  openapi: string
  paths: Record<string, Record<string, unknown>>
}

function isOpenApiDocument(value: unknown): value is OpenApiDocument {
  return (
    typeof value === 'object' &&
    value !== null &&
    'openapi' in value &&
    typeof value.openapi === 'string' &&
    'paths' in value &&
    typeof value.paths === 'object' &&
    value.paths !== null
  )
}

function documentMapQueryParameter(parameter: OpenApiParameter) {
  if (!('in' in parameter) || parameter.in !== 'query') return parameter
  const documentation = mapQueryDocumentation.get(parameter.name)
  if (!documentation) return parameter

  return {
    ...parameter,
    description:
      parameter.description ??
      (parameter.schema && 'description' in parameter.schema
        ? parameter.schema.description
        : undefined),
    ...documentation
  }
}

function documentMapQueryOperation(operation: unknown) {
  if (
    typeof operation !== 'object' ||
    operation === null ||
    !('parameters' in operation) ||
    !Array.isArray(operation.parameters)
  ) {
    return operation
  }

  return {
    ...operation,
    parameters: operation.parameters.map(documentMapQueryParameter)
  }
}

// Describe the coordinates independently of Elysia's URL input validation.
// OpenAPI serialization options belong to the generated parameter objects.
export function documentMapQueryParameters({
  route,
  responseValue
}: {
  route: string
  responseValue: unknown
}): OpenApiDocument | undefined {
  if (route !== '/openapi.json' || !isOpenApiDocument(responseValue)) return

  return {
    ...responseValue,
    paths: Object.fromEntries(
      Object.entries(responseValue.paths).map(([path, operations]) => [
        path,
        Object.fromEntries(
          Object.entries(operations).map(([method, operation]) => [
            method,
            documentMapQueryOperation(operation)
          ])
        )
      ])
    )
  }
}
