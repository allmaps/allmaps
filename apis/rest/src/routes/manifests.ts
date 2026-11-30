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
import type { Db } from '@allmaps/db'
import type { RestEnv } from '@allmaps/env/rest'

import { createElysia, createBetterAuthPlugin } from '../elysia.js'
import {
  iiifImportDetail,
  manifestImportBodySchema,
  resourceLimitSchema,
  resourceMapsQuerySchema
} from '../openapi.js'
import {
  queryManifests,
  queryManifestCoverage,
  createManifest,
  createManifestFromUrl,
  queryMaps
} from '@allmaps/api-shared/db'

const manifestParams = t.Object({
  manifestId: t.String({
    description: 'Allmaps manifest ID.',
    examples: [apiExamples.lynnManifestId]
  })
})

type CreateManifestBody = { url: string } | { url: string }[]

async function createManifestsFromBody(db: Db, body: CreateManifestBody) {
  if (Array.isArray(body)) {
    return Promise.all(body.map(({ url }) => createManifestFromUrl(db, url)))
  }

  return createManifestFromUrl(db, body.url)
}

export function createManifestsRoutes(
  env: RestEnv,
  betterAuth: BetterAuthContext
) {
  return createElysia({ name: 'manifests' })
    .use(createBetterAuthPlugin(betterAuth))
    .get(
      '/manifests',
      async ({ request, db, env, query, set, getLimitRole }) => {
        const userRole = await getLimitRole()
        const pagination = await createPagination(
          request,
          set,
          env.BETTER_AUTH_SECRET,
          userRole,
          'manifests:id:v1'
        )
        return queryManifests(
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
          georeferenced: t.Optional(
            t.Boolean({
              description:
                'Filter by whether any indexed canvas has an image with a current map record. Unfinished maps also count.'
            })
          ),
          limit: resourceLimitSchema,
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'Get IIIF Manifests',
          description:
            'List indexed IIIF Manifest records with links to their canvases and images. Use `georeferenced=true` to select manifests with at least one current map record on a linked image. For example, `GET /manifests?georeferenced=true&limit=10`.',
          tags: ['Manifests']
        }
      }
    )
    .get(
      '/manifests/random',
      async ({ db, env, query, set, getLimitRole }) => {
        const userRole = needsElevatedLimitRole(query.limit)
          ? await getLimitRole()
          : 'public'
        setCacheControl(set, 'private-no-store')
        const limit = clampLimit(query.limit, userRole)
        return queryRandom(
          limit,
          async (op, randomId, queryLimit) => {
            const manifests = await queryManifests(
              env.PUBLIC_REST_BASE_URL,
              db,
              {
                georeferenced: query.georeferenced,
                limit: queryLimit,
                randomManifestId: randomId,
                randomManifestIdOp: op,
                userRole
              },
              { expectRows: false, singular: false }
            )

            return Array.isArray(manifests) ? manifests : [manifests]
          },
          'Manifests not found'
        )
      },
      {
        query: t.Object({
          georeferenced: t.Optional(
            t.Boolean({
              description:
                'Filter by whether any indexed canvas has an image with a current map record. Unfinished maps also count.'
            })
          ),
          limit: resourceLimitSchema
        }),
        detail: {
          summary: 'Sample IIIF manifests',
          description:
            'Return an array of randomly selected indexed manifests. Use `limit` to set the maximum sample size and `georeferenced` to filter by the presence of current map records. For example, `GET /manifests/random?georeferenced=true&limit=3`.',
          tags: ['Manifests']
        }
      }
    )
    .get(
      '/manifests/:manifestId',
      async ({ db, params, env, query, set }) => {
        setCacheControl(set, 'public-medium')
        return queryManifests(
          env.PUBLIC_REST_BASE_URL,
          db,
          { manifestId: params.manifestId, georeferenced: query.georeferenced },
          { expectRows: true, singular: true }
        )
      },
      {
        params: manifestParams,
        query: t.Object({
          georeferenced: t.Optional(
            t.Boolean({
              description:
                'Filter by whether any indexed canvas has an image with a current map record. Unfinished maps also count.'
            })
          )
        }),
        detail: {
          summary: 'Get a single IIIF Manifest',
          description:
            'Retrieve the Allmaps manifest record, including the source IIIF URI and indexed canvases. An optional `georeferenced` filter can exclude the record and produce `404`.',
          tags: ['Manifests']
        }
      }
    )
    .get(
      '/manifests/:manifestId/georeferenced',
      async ({ db, params, set }) => {
        setCacheControl(set, 'public-short')
        return queryManifestCoverage(db, params.manifestId)
      },
      {
        params: manifestParams,
        response: t.Object(
          {
            georeferencingUpdatedAt: t.Nullable(
              t.String({
                format: 'date-time',
                description: 'Latest update to a currently published map'
              })
            ),
            mapCount: t.Integer({
              minimum: 0,
              description:
                'Distinct current unarchived maps on indexed manifest images, including unfinished maps'
            }),
            georeferencedMapCount: t.Integer({
              minimum: 0,
              description:
                'Distinct current unarchived maps on indexed manifest images published in the Annotations API'
            }),
            canvasCount: t.Nullable(
              t.Integer({
                minimum: 0,
                description:
                  'Indexed canvases linked to the manifest. Null for an absent manifest.'
              })
            ),
            georeferencedCanvasCount: t.Integer({
              minimum: 0,
              description: 'Indexed canvases with at least one published map'
            })
          },
          {
            examples: [
              {
                mapCount: 31,
                georeferencedMapCount: 31,
                canvasCount: 31,
                georeferencedCanvasCount: 23,
                georeferencingUpdatedAt: '2026-07-28T14:38:08.114Z'
              }
            ]
          }
        ),
        detail: {
          summary:
            'Get published georeferencing coverage for the indexed IIIF Manifest',
          description:
            'Report published coverage across the manifest’s indexed canvases. Compare `georeferencedCanvasCount` with `canvasCount` to measure coverage. An unindexed manifest returns `canvasCount: null`.',
          tags: ['Manifests']
        }
      }
    )
    .get(
      '/manifests/:manifestId/maps',
      ({ request, env, db, params, set }) => {
        const queryParams = normalizeMapsQueryParams(request)
        setCacheControl(set, 'public-medium')
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          db,
          {
            ...queryParams,
            manifestId: params.manifestId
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
        params: manifestParams,
        query: resourceMapsQuerySchema,
        detail: {
          summary: 'Get maps for a single IIIF Manifest',
          description:
            'Return all matching current georeferenced map records across the manifest’s indexed canvases. Returns `404` when no maps match.',
          tags: ['Manifests']
        }
      }
    )
    .get(
      '/manifests/:manifestId/maps.geojson',
      ({ request, env, db, params, set }) => {
        const queryParams = normalizeMapsQueryParams(request)
        setCacheControl(set, 'public-medium')
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          db,
          {
            ...queryParams,
            manifestId: params.manifestId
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
        params: manifestParams,
        query: resourceMapsQuerySchema,
        detail: {
          summary: 'Get maps for a single IIIF Manifest as GeoJSON',
          description:
            'Return all matching map footprints across the manifest as a GeoJSON `FeatureCollection`. Returns `404` when no maps match.',
          tags: ['Manifests']
        }
      }
    )
    .post(
      '/manifests',
      ({ db, body, set }) => {
        setCacheControl(set, 'private-no-store')
        return createManifestsFromBody(db, body)
      },
      {
        importIiif: true,
        body: manifestImportBodySchema,
        detail: {
          ...iiifImportDetail,
          summary: 'Import IIIF manifests',
          description:
            'Import one or more IIIF Presentation Manifests by URL. Allmaps indexes the canvases and their image links. Send one object with a `url` property or an array of them. Allmaps admins and collaborators only.',
          tags: ['Manifests']
        }
      }
    )
    .put(
      '/manifests/:manifestId',
      async ({ db, params, body, set }) => {
        setCacheControl(set, 'private-no-store')
        // TODO: add checkseum and check checksum matches manifest at URL before creating/updating
        return createManifest(db, params.manifestId, body.url)
      },
      {
        params: t.Object({ manifestId: t.String() }),
        body: t.Object({ url: t.String(), checksum: t.String() }),
        detail: {
          hide: true,
          summary: 'Create or update a IIIF Manifest from a IIIF URL',
          tags: ['Manifests']
        }
      }
    )
}
