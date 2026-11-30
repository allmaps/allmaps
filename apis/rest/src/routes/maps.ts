import {
  createPagination,
  paginationQueryProperties,
  paginationDetail,
  ResponseError,
  normalizeMapsQueryParams,
  setCacheControl
} from '@allmaps/api-shared'
import { t } from 'elysia'
import { validateGeoreferencedMap } from '@allmaps/annotation'
import type { Db } from '@allmaps/db'

import {
  queryMaps,
  queryChecksums,
  archiveMap,
  resolveImageServices
} from '@allmaps/api-shared/db'

import {
  RegExpRoute,
  createElysia,
  createBetterAuthPlugin,
  error
} from '../elysia.js'
import { adminDetail } from '../openapi.js'
import type { BetterAuthContext } from '@allmaps/db/auth'
import type { RestEnv } from '@allmaps/env/rest'

const mapsQuerySchema = t.Object({
  limit: t.Optional(t.Number()),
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

const mapRoute = new RegExpRoute<{
  mapId: string
  version?: string
  ext?: string
}>(
  'mapId',
  /^(?<mapId>[0-9a-f]{16})(@(?<version>[0-9a-f]{16}))?(\.(?<ext>geojson))?$/
)

async function writeMaps(db: Db, env: RestEnv, body: unknown, mapId?: string) {
  if (!env.LIVE_IMPORT_SECRET) {
    return error(503, 'Georeference imports are not configured')
  }

  const path =
    mapId === undefined ? '/maps' : `/maps/${encodeURIComponent(mapId)}`
  const url = new URL(`${env.PUBLIC_LIVE_BASE_URL}${path}`)
  const localHttp =
    url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (
    (url.protocol !== 'https:' && !localHttp) ||
    url.username ||
    url.password
  ) {
    return error(503, 'Live imports require HTTPS or local HTTP')
  }

  const mapOrMaps = validateGeoreferencedMap(body)
  if (mapId !== undefined && Array.isArray(mapOrMaps))
    throw new ResponseError('body must be a single map', 400)

  const maps = Array.isArray(mapOrMaps) ? mapOrMaps : [mapOrMaps]
  const serviceUris = new Set(
    maps
      .filter((map) => map.resource.type !== 'Canvas')
      .map((map) => map.resource.id)
  )
  for (const uri of serviceUris) await resolveImageServices(db, [uri])

  const response = await fetch(url, {
    method: mapId === undefined ? 'POST' : 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.LIVE_IMPORT_SECRET}`
    },
    redirect: 'error',
    body: JSON.stringify(mapOrMaps)
  })

  if (response.status === 401 || response.status === 403) {
    return error(502, 'Live import authentication failed')
  }
  if (response.status === 503) {
    return error(503, 'Georeference imports are unavailable')
  }

  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new ResponseError(
      (data as { error?: string }).error ?? `Live API error ${response.status}`,
      response.status
    )
  }
  return response.json()
}

export function createMapsRoutes(betterAuth: BetterAuthContext) {
  return createElysia({
    name: 'maps-routes'
  })
    .use(createBetterAuthPlugin(betterAuth))
    .delete(
      '/maps/:mapId',
      ({ db, params, set }) => {
        setCacheControl(set, 'private-no-store')
        return archiveMap(db, params.mapId)
      },
      {
        admin: true,
        params: t.Object({ mapId: t.String() }),
        detail: {
          ...adminDetail,
          summary: 'Archive a map',
          description:
            'Archive this map without deleting its data. Historical annotations and individual REST reads remain available. The next saved editor change on its image unarchives the image and all its maps.',
          tags: ['Maps']
        }
      }
    )
    .get(
      '/maps',
      async ({ request, env, db, set, getLimitRole }) => {
        const queryParams = normalizeMapsQueryParams(request)
        const userRole = await getLimitRole()
        const pagination = await createPagination(
          request,
          set,
          env.BETTER_AUTH_SECRET,
          userRole,
          queryParams.intersectsWith || queryParams.containedBy
            ? 'maps:scale:v1'
            : 'maps:updated:v1'
        )
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          db,
          { ...queryParams, userRole, pagination },
          {
            format: 'map',
            expectRows: false,
            singular: false,
            excludeArchived: true
          }
        )
      },
      {
        query: t.Object({
          ...mapsQuerySchema.properties,
          ...paginationQueryProperties
        }),
        detail: { ...paginationDetail, summary: 'Get maps', tags: ['Maps'] }
      }
    )
    .get(
      '/maps.geojson',
      async ({ request, env, db, set, getLimitRole }) => {
        const queryParams = normalizeMapsQueryParams(request)
        const userRole = await getLimitRole()
        const pagination = await createPagination(
          request,
          set,
          env.BETTER_AUTH_SECRET,
          userRole,
          queryParams.intersectsWith || queryParams.containedBy
            ? 'maps:scale:v1'
            : 'maps:updated:v1'
        )
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          db,
          { ...queryParams, userRole, pagination },
          {
            format: 'geojson',
            expectRows: false,
            singular: false,
            excludeArchived: true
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
          summary: 'Get maps as GeoJSON',
          tags: ['Maps']
        }
      }
    )
    .post(
      '/maps',
      async ({ env, db, body, set }) => {
        setCacheControl(set, 'private-no-store')
        return writeMaps(db, env, body)
      },
      {
        admin: true,
        detail: {
          summary: 'Create maps from a Georeference Annotation',
          tags: ['Maps'],
          ...adminDetail
        }
      }
    )
    .get(
      '/maps/:mapId/versions',
      ({ env, db, params, set }) => {
        setCacheControl(set, 'public-medium')
        return queryChecksums(env.PUBLIC_ANNOTATIONS_BASE_URL, db, params.mapId)
      },
      {
        params: t.Object({ mapId: t.String() }),
        detail: {
          summary: 'Get all versions of a single map',
          tags: ['Maps']
        }
      }
    )

    .get(
      `/maps/${mapRoute.path}`,
      ({ env, db, params, set }) => {
        const { mapId, version, ext } = mapRoute.parse(params)
        setCacheControl(set, 'public-medium')
        const format = ext === 'geojson' ? 'geojson' : 'map'
        return queryMaps(
          env.PUBLIC_REST_BASE_URL,
          db,
          { mapId, ...(version ? { checksum: version } : {}) },
          { format, expectRows: true, singular: true }
        )
      },
      {
        params: mapRoute.params,
        detail: {
          summary: 'Get a single map',
          description: `Get a single map. Optionally specify .geojson extension to get the map in GeoJSON format.`,
          tags: ['Maps']
        }
      }
    )
    .patch(
      '/maps/:mapId',
      async ({ env, db, params, body, set }) => {
        setCacheControl(set, 'private-no-store')
        return writeMaps(db, env, body, params.mapId)
      },
      {
        admin: true,
        params: t.Object({ mapId: t.String() }),
        detail: { summary: 'Update a map', tags: ['Maps'], ...adminDetail }
      }
    )
}
