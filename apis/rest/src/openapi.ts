import { Image } from '@allmaps/iiif-parser'
import { t } from 'elysia'

import {
  apiExamples,
  mapsQuerySchema,
  intersectsDescription,
  containedByDescription
} from '@allmaps/api-shared/elysia'

export const sessionSecurity: Record<string, string[]>[] = [
  { sessionCookie: [] },
  { bearerAuth: [] }
]

export const adminDetail = {
  description: 'Allmaps admins only.',
  security: sessionSecurity,
  'x-badges': [{ name: 'Allmaps admin only', color: '#fd0' }]
}

export const authenticatedDetail = {
  description:
    'Authenticated users only. This route operates on the current user and their own resources.',
  security: sessionSecurity,
  'x-badges': [{ name: 'Authenticated', color: '#df0' }]
}

export const importResponses = {
  202: { description: 'Accepted for background import.' },
  400: { description: 'Invalid HTTP URL.' },
  413: {
    description: 'An individual import exceeds the queue message size limit.'
  },
  503: { description: 'The import queue is unavailable.' }
}

export const iiifImportDetail = {
  responses: importResponses,
  description:
    'Admins and collaborators only. Returns HTTP 202 after the queue accepts the resources.',
  security: sessionSecurity,
  'x-badges': [{ name: 'IIIF import', color: '#df0' }]
}

export const organizationOwnerDetail = {
  description:
    'Owners of this organization, collaborators, and Allmaps admins. Only admins change plans or create/delete organizations. Only admins and collaborators manage owners, slugs, domains, and collection display.',
  security: sessionSecurity,
  'x-badges': [{ name: 'Organization management', color: '#df0' }]
}

export const restMapsQuerySchema = t.Object({
  ...mapsQuerySchema.properties,
  intersects: t.Optional(
    t.Array(t.Number(), {
      description: intersectsDescription,
      examples: [[52.01, 4.36]]
    })
  ),
  containedBy: t.Optional(
    t.Array(t.Number(), {
      description: containedByDescription,
      examples: [[51.98, 4.3, 52.05, 4.42]]
    })
  )
})

export const resourceMapsQuerySchema = t.Omit(restMapsQuerySchema, ['limit'])

export const resourceLimitSchema = t.Optional(
  t.Number({
    description: 'Maximum number of records to return.',
    examples: [10]
  })
)

export const directoryLimitSchema = t.Optional(
  t.Number({
    description:
      'Maximum number of records to return. Allmaps admins and collaborators can use -1 without a cursor to return all matching records.',
    examples: [20, -1]
  })
)

export const archiveResponses = {
  200: {
    description: 'Archived successfully.',
    content: {
      'application/json': {
        schema: {
          type: 'object' as const,
          required: ['success'],
          properties: { success: { type: 'boolean' as const, enum: [true] } }
        },
        example: { success: true }
      }
    }
  },
  404: { description: 'Resource not found.' }
}

const imageImportExample = {
  url: Image.getInfoUrl(apiExamples.lynnImageService)
}
const manifestImportExample = { url: apiExamples.lynnManifestUrl }
export const organizationImageImportExample = {
  url: 'https://maps.example.org/iiif/3/atlas-sheet-007/info.json'
}
export const organizationManifestImportExample = {
  url: 'https://maps.example.org/iiif/atlas-1/manifest'
}

export const checksumSchema = t.String({ pattern: '^[0-9a-f]{16}$' })

export function iiifImportBodySchema(
  example: { url: string },
  second: { url: string },
  description: string
) {
  const item = t.Object({
    url: t.String({ format: 'uri', description, examples: [example.url] }),
    checksum: t.Optional(checksumSchema)
  })
  return t.Union([item, t.Array(item, { minItems: 1 })], {
    examples: [example, [example, second]]
  })
}

export const imageImportBodySchema = iiifImportBodySchema(
  imageImportExample,
  {
    url: 'https://dlc.services/iiif-img/7/4/0b0af56c-d836-4fe4-a9da-7ed66ea7a236/info.json'
  },
  'IIIF Image Service base URL or its info.json URL.'
)

export const manifestImportBodySchema = iiifImportBodySchema(
  manifestImportExample,
  {
    url: 'https://ark.digitalcommonwealth.org/ark:/50959/wd376720z/manifest'
  },
  'IIIF Presentation Manifest URL.'
)
