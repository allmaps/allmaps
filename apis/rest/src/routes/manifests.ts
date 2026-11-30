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

import type { BetterAuthContext } from '@allmaps/db/auth'
import type { Db } from '@allmaps/db'
import type { RestEnv } from '@allmaps/env/rest'

import { createElysia, createBetterAuthPlugin } from '../elysia.js'
import { iiifImportDetail } from '../openapi.js'
import {
  queryManifests,
  queryManifestCoverage,
  createManifest,
  createManifestFromUrl,
  queryMaps
} from '@allmaps/api-shared/db'

const mapsQuerySchema = t.Object({
  imageServiceDomain: t.Optional(t.String()),
  manifestDomain: t.Optional(t.String()),
  intersects: t.Optional(t.Array(t.Number())),
  containedBy: t.Optional(t.Array(t.Number())),
  minScale: t.Optional(t.Number()),
  maxScale: t.Optional(t.Number()),
  minArea: t.Optional(t.Number()),
  maxArea: t.Optional(t.Number()),
  modifiedAfter: t.Optional(t.String()),
  modifiedBefore: t.Optional(t.String())
})

const createManifestBodySchema = t.Union([
  t.Object({ url: t.String() }),
  t.Array(t.Object({ url: t.String() }))
])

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
          georeferenced: t.Optional(t.Boolean()),
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'Get IIIF Manifests',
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
        const limit = clampLimit(query.limit ?? 100, userRole)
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
          georeferenced: t.Optional(t.Boolean()),
          limit: t.Optional(t.Number())
        }),
        detail: { summary: 'Get a random IIIF Manifest', tags: ['Manifests'] }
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
        params: t.Object({ manifestId: t.String() }),
        query: t.Object({ georeferenced: t.Optional(t.Boolean()) }),
        detail: { summary: 'Get a single IIIF Manifest', tags: ['Manifests'] }
      }
    )
    .get(
      '/manifests/:manifestId/georeferenced',
      async ({ db, params, set }) => {
        setCacheControl(set, 'public-short')
        return queryManifestCoverage(db, params.manifestId)
      },
      {
        params: t.Object({ manifestId: t.String() }),
        response: t.Object({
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
        }),
        detail: {
          summary:
            'Get published georeferencing coverage for the indexed IIIF Manifest',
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
        params: t.Object({ manifestId: t.String() }),
        query: mapsQuerySchema,
        detail: {
          summary: 'Get maps for a single IIIF Manifest',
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
        params: t.Object({ manifestId: t.String() }),
        query: mapsQuerySchema,
        detail: {
          summary: 'Get maps for a single IIIF Manifest as GeoJSON',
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
        body: createManifestBodySchema,
        detail: {
          summary: 'Create a IIIF Manifest from a IIIF URL',
          tags: ['Manifests'],
          ...iiifImportDetail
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
