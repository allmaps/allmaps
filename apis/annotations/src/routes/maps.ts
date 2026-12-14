import { readAnnotationQuery } from '../query.js'
import { apiExamples, mapsQuerySchema } from '@allmaps/api-shared/elysia'
import {
  readBrowsePage,
  paginationQueryProperties,
  paginationDetail,
  normalizeMapsQueryParams,
  queryRandom,
  setCacheControl
} from '@allmaps/api-shared'
import { t } from 'elysia'

import { generateAnnotation, type GeoreferencedMap } from '@allmaps/annotation'
import { queryMaps } from '@allmaps/api-shared/db'

import type { BetterAuthContext } from '@allmaps/db/auth'
import type { AnnotationsEnv } from '@allmaps/env/annotations'

import { createElysia, createBetterAuthPlugin, RegExpRoute } from '../elysia.js'

const mapRoute = new RegExpRoute<{
  mapId: string
  checksum?: string
  ext?: string
}>('mapId', /^(?<mapId>[0-9a-f]+)(@(?<checksum>[0-9a-f]+))?(\.(?<ext>\w+))?$/, {
  description: 'Allmaps map ID with an optional @version and .geojson suffix.',
  examples: [
    apiExamples.saigonMapId,
    `${apiExamples.saigonMapId}@${apiExamples.saigonMapVersion}`
  ]
})

export function createMapsRoutes(
  env: AnnotationsEnv,
  betterAuth: BetterAuthContext
) {
  return createElysia({ name: 'maps' })
    .use(createBetterAuthPlugin(betterAuth))
    .get(
      '/maps',
      async ({ request, query, env, db, set, getLimitRole }) => {
        const queryParams = normalizeMapsQueryParams(request)
        const { userRole, pagination } = await readBrowsePage(
          request,
          set,
          env.BETTER_AUTH_SECRET,
          {
            cursor: query.cursor,
            limit: queryParams.limit,
            getRole: getLimitRole,
            order: queryParams.intersectsWith
              ? queryParams.intersectsWith.length === 2
                ? 'maps:scale:v1'
                : undefined
              : 'maps:updated:v1'
          }
        )
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          env.PUBLIC_THUMBNAILS_BASE_URL,
          db,
          { ...queryParams, userRole, pagination },
          {
            id: request.url,
            format: 'annotation',
            excludeArchived: true,
            expectRows: false,
            singular: false
          }
        )
      },
      {
        query: t.Object({
          ...mapsQuerySchema.properties,
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'Get Georeference Annotations',
          description:
            'Search current georeferenced maps and return an `AnnotationPage`. Filter by location, source domain, scale, area, or modification date. Each annotation identifies the IIIF resource and includes ground control points and a mask where available. Cursor browsing supports recent edits with optional modifiedAfter, or a point intersection with optional maxArea. For example, `GET /maps?intersects=52.01,4.36&limit=10`.',
          tags: ['Maps']
        }
      }
    )
    .get(
      '/maps.geojson',
      async ({ request, env, db, set, getLimitRole }) => {
        const { filters, userRole } = await readAnnotationQuery(
          request,
          getLimitRole
        )
        setCacheControl(
          set,
          userRole === 'public' ? 'public-short' : 'private-no-store'
        )
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          env.PUBLIC_THUMBNAILS_BASE_URL,
          db,
          { ...filters, userRole },
          {
            id: request.url,
            format: 'geojson',
            excludeArchived: true,
            expectRows: false,
            singular: false
          }
        )
      },
      {
        query: mapsQuerySchema,
        detail: {
          summary: 'Get map footprints as GeoJSON',
          description:
            'Return a GeoJSON `FeatureCollection` with one geographic footprint per matching map. Each feature includes the map record in `properties`. For example, `GET /maps.geojson?containedBy=51.98,4.30,52.05,4.42&limit=10`.',
          tags: ['Maps']
        }
      }
    )
    .get(
      '/maps/random',
      async ({ request, env, db, set }) => {
        setCacheControl(set, 'private-no-store')
        const baseQuery = {
          ...normalizeMapsQueryParams(request),
          limit: 1
        }
        const maps = await queryRandom(
          1,
          async (op, randomMapId, limit) =>
            (await queryMaps(
              env.PUBLIC_ANNOTATIONS_BASE_URL,
              env.PUBLIC_THUMBNAILS_BASE_URL,
              db,
              {
                ...baseQuery,
                limit,
                randomMapId,
                randomMapIdOp: op
              },
              {
                format: 'map',
                excludeArchived: true,
                expectRows: false,
                singular: false
              }
            )) as GeoreferencedMap[],
          'Maps not found'
        )

        return generateAnnotation(maps[0])
      },
      {
        query: mapsQuerySchema,
        detail: {
          summary: 'Get one random Georeference Annotation',
          description:
            'Pick one current georeferenced map that matches the search filters and return its `Annotation`. Returns `404` when nothing matches. For example, `GET /maps/random?manifestDomain=gallica.bnf.fr`.',
          tags: ['Maps']
        }
      }
    )
    .get(
      `/maps/${mapRoute.path}`,
      ({ env, db, params, request, set }) => {
        const { mapId, checksum, ext } = mapRoute.parse(params)
        setCacheControl(set, 'public-medium')
        const format = ext === 'geojson' ? 'geojson' : 'annotation'
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          env.PUBLIC_THUMBNAILS_BASE_URL,
          db,
          {
            ...normalizeMapsQueryParams(request),
            mapId,
            ...(checksum ? { checksum } : {})
          },
          { format, excludeArchived: true, expectRows: true, singular: true }
        )
      },
      {
        params: mapRoute.params,
        query: mapsQuerySchema,
        detail: {
          summary: 'Get a Georeference Annotation',
          description:
            'Retrieve a single `Annotation` by Allmaps map ID. Append `@{version}` to retrieve a saved version, `.geojson` to return a GeoJSON `Feature`, or both. For example, `GET /maps/1bfb1eb4198e7240@c83337fa4b8051c9`.',
          tags: ['Maps']
        }
      }
    )
}
