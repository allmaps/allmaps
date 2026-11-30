import { apiExamples, mapsQuerySchema } from '@allmaps/api-shared/elysia'
import {
  createPagination,
  paginationQueryProperties,
  paginationDetail,
  ResponseError,
  normalizeMapsQueryParams
} from '@allmaps/api-shared'
import { t } from 'elysia'

import { queryMaps, queryOrganizationBySlug } from '@allmaps/api-shared/db'

import type { BetterAuthContext } from '@allmaps/db/auth'
import type { AnnotationsEnv } from '@allmaps/env/annotations'

import { createElysia, createBetterAuthPlugin, RegExpRoute } from '../elysia.js'

const organizationRoute = new RegExpRoute<{
  organizationSlug: string
  ext?: string
}>(
  'organizationSlug',
  /^(?<organizationSlug>[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.(?<ext>\w+))?$/,
  {
    description: 'Organization slug with an optional .geojson suffix.',
    examples: [
      apiExamples.bnfOrganizationSlug,
      `${apiExamples.bnfOrganizationSlug}.geojson`
    ]
  }
)

export function createOrganizationsRoutes(
  env: AnnotationsEnv,
  betterAuth: BetterAuthContext
) {
  return createElysia({ name: 'organizations' })
    .use(createBetterAuthPlugin(betterAuth))
    .get(
      `/organizations/${organizationRoute.path}`,
      async ({ request, env, db, params, set, getOrganizationLimitRole }) => {
        const { organizationSlug, ext } = organizationRoute.parse(params)
        const organization = await queryOrganizationBySlug(
          db,
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          organizationSlug
        )

        if (!organization || !organization.plan) {
          throw new ResponseError('Organization not found', 404)
        }

        const filters = normalizeMapsQueryParams(request)
        const userRole = await getOrganizationLimitRole({
          slug: organizationSlug
        })
        const pagination = await createPagination(
          request,
          set,
          env.BETTER_AUTH_SECRET,
          userRole,
          filters.intersectsWith || filters.containedBy
            ? 'maps:scale:v1'
            : 'maps:updated:v1',
          'public-medium'
        )
        const format = ext === 'geojson' ? 'geojson' : 'annotation'
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          db,
          {
            ...filters,
            organizationSlug,
            userRole,
            pagination
          },
          {
            id: request.url,
            format,
            excludeArchived: true,
            expectRows: false,
            singular: false
          }
        )
      },
      {
        params: organizationRoute.params,
        query: t.Object({
          ...mapsQuerySchema.properties,
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'Get annotations for an organization',
          description:
            'Retrieve an `AnnotationPage` for current georeferenced maps associated with a partner organization’s IIIF image domains. Use the organization slug from the REST API. Append `.geojson` for a GeoJSON `FeatureCollection` of footprints. For example, `GET /organizations/bnf?limit=10`.',
          tags: ['Organizations']
        }
      }
    )
}
