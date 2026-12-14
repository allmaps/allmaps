import { apiExamples, mapsQuerySchema } from '@allmaps/api-shared/elysia'
import {
  readBrowsePage,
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
      async ({
        request,
        query,
        env,
        db,
        params,
        set,
        getOrganizationLimitRole
      }) => {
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
        const { userRole, pagination } = await readBrowsePage(
          request,
          set,
          env.BETTER_AUTH_SECRET,
          {
            cursor: query.cursor,
            limit: filters.limit,
            getRole: (current) =>
              getOrganizationLimitRole({ slug: organizationSlug }, current),
            order: ext ? undefined : 'maps:updated:v1',
            publicCache: 'public-medium'
          }
        )
        const format = ext === 'geojson' ? 'geojson' : 'annotation'
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          env.PUBLIC_THUMBNAILS_BASE_URL,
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
            'Retrieve an `AnnotationPage` for current georeferenced maps associated with a partner organization’s IIIF image domains. Use the organization slug from the REST API. Append `.geojson` for a GeoJSON `FeatureCollection` of footprints. Cursor browsing supports recent edits in the AnnotationPage format with optional modifiedAfter. For example, `GET /organizations/bnf?limit=10`.',
          tags: ['Organizations']
        }
      }
    )
}
