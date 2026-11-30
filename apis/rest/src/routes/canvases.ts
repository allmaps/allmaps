import {
  createPagination,
  paginationQueryProperties,
  paginationDetail,
  clampLimit,
  needsElevatedLimitRole,
  normalizeMapsQueryParams,
  queryRandom,
  setCacheControl
} from '@allmaps/api-shared'
import { t } from 'elysia'

import { apiExamples } from '@allmaps/api-shared/elysia'

import type { BetterAuthContext } from '@allmaps/db/auth'
import type { RestEnv } from '@allmaps/env/rest'

import { createElysia, createBetterAuthPlugin } from '../elysia.js'
import { resourceLimitSchema, resourceMapsQuerySchema } from '../openapi.js'
import { queryCanvases, queryMaps } from '@allmaps/api-shared/db'

const canvasParams = t.Object({
  canvasId: t.String({
    description: 'Allmaps canvas ID.',
    examples: [apiExamples.lynnCanvasId]
  })
})

const canvasesQuerySchema = t.Object({
  georeferenced: t.Optional(
    t.Boolean({
      description:
        'Filter by whether any image on the canvas has a current map record. Unfinished maps also count.'
    })
  ),
  limit: resourceLimitSchema
})

export function createCanvasesRoutes(
  env: RestEnv,
  betterAuth: BetterAuthContext
) {
  return createElysia({ name: 'canvases' })
    .use(createBetterAuthPlugin(betterAuth))
    .get(
      '/canvases',
      async ({ request, db, env, query, set, getLimitRole }) => {
        const userRole = await getLimitRole()
        const pagination = await createPagination(
          request,
          set,
          env.BETTER_AUTH_SECRET,
          userRole,
          'canvases:id:v1'
        )
        return queryCanvases(
          env.PUBLIC_REST_BASE_URL,
          db,
          {
            georeferenced: query.georeferenced,
            limit: query.limit,
            userRole,
            pagination
          },
          { expectRows: false, singular: false }
        )
      },
      {
        query: t.Object({
          ...canvasesQuerySchema.properties,
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'Get IIIF Canvases',
          description:
            'List indexed IIIF Canvas records with links to images and manifests. Use `georeferenced=true` to select canvases with a current map record on a linked image. For example, `GET /canvases?georeferenced=true&limit=10`.',
          tags: ['Canvases']
        }
      }
    )
    .get(
      '/canvases/random',
      async ({ db, env, query, set, getLimitRole }) => {
        const userRole = needsElevatedLimitRole(query.limit)
          ? await getLimitRole()
          : 'public'
        setCacheControl(set, 'private-no-store')
        const limit = clampLimit(query.limit, userRole)
        return queryRandom(
          limit,
          async (op, randomId, queryLimit) => {
            const canvases = await queryCanvases(
              env.PUBLIC_REST_BASE_URL,
              db,
              {
                georeferenced: query.georeferenced,
                limit: queryLimit,
                randomCanvasId: randomId,
                randomCanvasIdOp: op,
                userRole
              },
              { expectRows: false, singular: false }
            )

            return Array.isArray(canvases) ? canvases : [canvases]
          },
          'Canvases not found'
        )
      },
      {
        query: canvasesQuerySchema,
        detail: {
          summary: 'Sample IIIF canvases',
          description:
            'Return an array of randomly selected indexed canvases. Use `limit` to set the maximum sample size. For example, `GET /canvases/random?georeferenced=false&limit=3`.',
          tags: ['Canvases']
        }
      }
    )
    .get(
      '/canvases/:canvasId',
      async ({ db, env, params, query, set }) => {
        setCacheControl(set, 'public-medium')
        return queryCanvases(
          env.PUBLIC_REST_BASE_URL,
          db,
          { canvasId: params.canvasId, georeferenced: query.georeferenced },
          { expectRows: true, singular: true }
        )
      },
      {
        params: canvasParams,
        query: t.Object({
          georeferenced: t.Optional(
            t.Boolean({
              description:
                'Filter by whether any image on the canvas has a current map record. Unfinished maps also count.'
            })
          )
        }),
        detail: {
          summary: 'Get a single IIIF Canvas',
          description:
            'Retrieve the Allmaps canvas record, including its source IIIF URI and links to images and manifests. An optional `georeferenced` filter can exclude the record and produce `404`.',
          tags: ['Canvases']
        }
      }
    )
    .get(
      '/canvases/:canvasId/maps',
      ({ request, env, db, params, set }) => {
        const queryParams = normalizeMapsQueryParams(request)
        setCacheControl(set, 'public-medium')
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          db,
          {
            ...queryParams,
            canvasId: params.canvasId
          },
          {
            format: 'map',
            expectRows: true,
            singular: false,
            resultScope: 'complete'
          }
        )
      },
      {
        params: canvasParams,
        query: resourceMapsQuerySchema,
        detail: {
          summary: 'Get maps for a single IIIF Canvas',
          description:
            'Return all matching current georeferenced map records for images linked to the canvas. Returns `404` when no maps match.',
          tags: ['Canvases']
        }
      }
    )
    .get(
      '/canvases/:canvasId/maps.geojson',
      ({ request, env, db, params, set }) => {
        const queryParams = normalizeMapsQueryParams(request)
        setCacheControl(set, 'public-medium')
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          db,
          {
            ...queryParams,
            canvasId: params.canvasId
          },
          {
            format: 'geojson',
            expectRows: true,
            singular: false,
            resultScope: 'complete'
          }
        )
      },
      {
        params: canvasParams,
        query: resourceMapsQuerySchema,
        detail: {
          summary: 'Get maps for a single IIIF Canvas as GeoJSON',
          description:
            'Return the matching map footprints for images linked to the canvas as a GeoJSON `FeatureCollection`. Returns `404` when no maps match.',
          tags: ['Canvases']
        }
      }
    )
}
