import {
  LiveImportError,
  liveMapTarget,
  parseMapOverwrite,
  resolveMapImages,
  saveMapsToLive
} from '@allmaps/api-shared/map-imports'
import {
  readBrowsePage,
  paginationQueryProperties,
  paginationDetail,
  ResponseError,
  normalizeMapsQueryParams,
  needsElevatedLimitRole,
  setCacheControl
} from '@allmaps/api-shared'
import { t } from 'elysia'
import { ZodError } from 'zod'
import type { DocumentDecoration } from 'elysia'

import {
  apiExamples,
  mapFiltersDescription,
  mapSortDescription
} from '@allmaps/api-shared/elysia'

import {
  batchImportTasks,
  type ProcessingQueue,
  type ProcessingQueues
} from '@allmaps/api-shared/processing'
import { validateGeoreferencedMap } from '@allmaps/annotation'
import type { Db } from '@allmaps/db'

import {
  queryMaps,
  queryChecksums,
  archiveMap,
  uploadedMapManifestTasks
} from '@allmaps/api-shared/db'

import {
  RegExpRoute,
  createElysia,
  createBetterAuthPlugin,
  error
} from '../elysia.js'
import type { RestEnv } from '@allmaps/env/rest'
import {
  adminDetail,
  archiveResponses,
  restMapsQuerySchema
} from '../openapi.js'
import type { BetterAuthContext } from '@allmaps/db/auth'

const mapWriteParams = t.Object({
  mapId: t.String({
    description: 'Allmaps map ID.',
    examples: [apiExamples.exampleId]
  })
})

const mapExample = {
  type: 'GeoreferencedMap',
  resource: {
    id: 'https://maps.example.org/iiif/3/atlas-sheet-007',
    type: 'ImageService3',
    width: 1000,
    height: 800
  },
  gcps: [
    { resource: [0, 0], geo: [4.35, 52.02] },
    { resource: [1000, 0], geo: [4.37, 52.02] },
    { resource: [0, 800], geo: [4.35, 52.01] }
  ],
  resourceMask: [
    [0, 0],
    [1000, 0],
    [1000, 800],
    [0, 800]
  ],
  transformation: { type: 'polynomial', options: { order: 1 } }
}

const mapRoute = new RegExpRoute<{
  mapId: string
  version?: string
  ext?: string
}>(
  'mapId',
  /^(?<mapId>[0-9a-f]{16})(@(?<version>[0-9a-f]{16}))?(\.(?<ext>geojson))?$/,
  {
    description:
      'Allmaps map ID with an optional @version and .geojson suffix.',
    examples: [
      apiExamples.saigonMapId,
      `${apiExamples.saigonMapId}@${apiExamples.saigonMapVersion}.geojson`
    ]
  }
)

async function updateMap(
  db: Db,
  env: RestEnv,
  body: unknown,
  queue: ProcessingQueue | undefined,
  mapId: string
) {
  const target = liveMapTarget(env, mapId)
  const map = validateGeoreferencedMap(body)
  if (Array.isArray(map))
    throw new ResponseError('body must be a single map', 400)
  const maps = [map]
  await resolveMapImages(db, maps)
  const saved = await saveMapsToLive(target, map)
  try {
    const tasks = await uploadedMapManifestTasks(db, maps)
    for (const batch of batchImportTasks(tasks)) {
      if (!queue) throw new Error('Processing queue is unavailable')
      await queue.sendBatch(batch)
    }
  } catch (cause) {
    console.error('Maps saved but manifest scheduling failed', cause)
    // Keep the successful save and its IDs visible to clients, even if a batch failed.
    const warning = {
      manifestProcessingWarning:
        'Maps saved, but manifest processing could not be queued.'
    }
    return Array.isArray(saved)
      ? saved.map((image) => ({ ...image, ...warning }))
      : { ...saved, ...warning }
  }
  return saved
}

const manifestProcessingDescription =
  'After a successful save, REST queues missing or stale manifest processing using resource.partOf and known canvas links. A queue failure adds manifestProcessingWarning to the saved result.'

export function createMapsRoutes(
  betterAuth: BetterAuthContext,
  schemasBaseUrl: string,
  queues?: ProcessingQueues
) {
  const mapSchemas = [2, 1].map((version) => ({
    $ref: new URL(`/map/${version}/schema.json`, schemasBaseUrl).href
  }))

  async function queueMapUpload(
    body: unknown,
    env: RestEnv,
    type: 'replace-maps' | 'save-maps-if-empty'
  ) {
    if (!env.LIVE_IMPORT_SECRET)
      return error(503, 'Georeference imports are not configured')
    let validated: ReturnType<typeof validateGeoreferencedMap>
    try {
      validated = validateGeoreferencedMap(body)
    } catch (cause) {
      if (cause instanceof ZodError)
        return error(400, 'Invalid georeferenced map')
      throw cause
    }
    const maps = Array.isArray(validated) ? validated : [validated]
    if (!maps.length) throw new ResponseError('Expected at least one map', 400)
    // The Live API accepts a maximum JSON request body of 100 KiB.
    if (new TextEncoder().encode(JSON.stringify(maps)).byteLength > 100 * 1024)
      throw new ResponseError('Map upload exceeds 100 KiB', 413)
    const queue = queues?.bulk
    if (!queue) throw new ResponseError('Map import queue is unavailable', 503)
    const [batch] = batchImportTasks([{ type, maps }])
    try {
      await queue.sendBatch(batch)
    } catch (cause) {
      console.error('Map import queue submission failed', cause)
      throw new ResponseError('Map import queue is unavailable', 503)
    }
    return new Response(null, { status: 202 })
  }

  const replaceMapsRequestBody: DocumentDecoration['requestBody'] = {
    required: true,
    content: {
      'application/json': {
        schema: {
          anyOf: [
            ...mapSchemas,
            ...mapSchemas.map((items) => ({ type: 'array' as const, items }))
          ]
        },
        examples: {
          single: { summary: 'One map', value: mapExample },
          batch: { summary: 'Map array', value: [mapExample] }
        }
      }
    }
  }

  const updateMapRequestBody: DocumentDecoration['requestBody'] = {
    required: true,
    content: {
      'application/json': {
        schema: { anyOf: mapSchemas },
        example: mapExample
      }
    }
  }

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
        params: mapWriteParams,
        detail: {
          ...adminDetail,
          summary: 'Archive a map',
          description:
            'Archive a map without deleting its data. Archiving removes the map from map searches. Direct reads and historical annotations remain available. The next saved Editor change on the image unarchives the image and all its maps. Allmaps admins only.',
          tags: ['Maps'],
          responses: archiveResponses
        }
      }
    )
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
            order: 'maps:updated:v1'
          }
        )
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          env.PUBLIC_THUMBNAILS_BASE_URL,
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
          ...restMapsQuerySchema.properties,
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'Get maps',
          description:
            'Search current georeferenced map records. ' +
            mapFiltersDescription +
            ' ' +
            mapSortDescription +
            ' Cursor browsing supports recent edits with an optional modifiedAfter filter. For example, `GET /maps?intersects=52.01,4.36&limit=10`.',
          tags: ['Maps']
        }
      }
    )
    .get(
      '/maps.geojson',
      async ({ request, env, db, set, getLimitRole }) => {
        const queryParams = normalizeMapsQueryParams(request)
        const userRole = needsElevatedLimitRole(queryParams.limit)
          ? await getLimitRole()
          : 'public'
        setCacheControl(
          set,
          userRole === 'public' ? 'public-short' : 'private-no-store'
        )
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          env.PUBLIC_THUMBNAILS_BASE_URL,
          db,
          { ...queryParams, userRole },
          {
            format: 'geojson',
            expectRows: false,
            singular: false,
            excludeArchived: true
          }
        )
      },
      {
        query: restMapsQuerySchema,
        detail: {
          summary: 'Get maps as GeoJSON',
          description:
            'Search current georeferenced maps and return a GeoJSON `FeatureCollection` with one geographic footprint per result. Each feature includes the map record in `properties`. For example, `GET /maps.geojson?containedBy=51.98,4.30,52.05,4.42&limit=10`.',
          tags: ['Maps']
        }
      }
    )
    .post(
      '/maps',
      ({ request, body, env, set }) => {
        setCacheControl(set, 'private-no-store')
        const overwrite = parseMapOverwrite(request.url)
        return queueMapUpload(
          body,
          env,
          overwrite ? 'replace-maps' : 'save-maps-if-empty'
        )
      },
      {
        admin: true,
        detail: {
          ...adminDetail,
          summary: 'Import maps on one or more images',
          description:
            '**By default, this replaces all current maps on each submitted image.** Set `overwrite=false` to skip images that already have maps at save time. Send one `GeoreferencedMap` object or an array of them. Include every map you want to keep on each image. Returns an empty HTTP 202 after the complete upload is queued. A background worker resolves images, saves maps, and schedules parent manifests. Allmaps admins only.',
          parameters: [
            {
              name: 'overwrite',
              in: 'query',
              required: false,
              schema: { type: 'boolean', default: true },
              description:
                'Set to false to skip images that already have maps at save time.'
            }
          ],
          responses: {
            202: { description: 'Map upload accepted for processing' },
            400: { description: 'Invalid map or overwrite parameter' },
            413: { description: 'Map upload exceeds 100 KiB' },
            503: { description: 'Map import queue is unavailable' }
          },
          tags: ['Maps'],
          requestBody: replaceMapsRequestBody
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
        params: t.Object({
          mapId: t.String({
            description: 'Allmaps map ID.',
            examples: [apiExamples.saigonMapId]
          })
        }),
        detail: {
          summary: 'Get all versions of a single map',
          description:
            'List saved versions of a map, newest update first. Each entry contains versioned map and image URLs on the Annotations API and creation and update timestamps.',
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
          env.PUBLIC_THUMBNAILS_BASE_URL,
          db,
          { mapId, ...(version ? { checksum: version } : {}) },
          { format, expectRows: true, singular: true }
        )
      },
      {
        params: mapRoute.params,
        detail: {
          summary: 'Get a single map',
          description:
            'Retrieve the current map record. Append `@{version}` to retrieve a saved version, `.geojson` to return a GeoJSON `Feature`, or both.',
          tags: ['Maps']
        }
      }
    )
    .patch(
      '/maps/:mapId',
      async ({ env, db, params, body, set }) => {
        setCacheControl(set, 'private-no-store')
        try {
          return await updateMap(
            db,
            env,
            body,
            queues?.interactive,
            params.mapId
          )
        } catch (cause) {
          if (cause instanceof LiveImportError)
            return error(cause.status, cause.message)
          throw cause
        }
      },
      {
        admin: true,
        params: mapWriteParams,
        detail: {
          ...adminDetail,
          summary: 'Update a map',
          description:
            'Save one complete `GeoreferencedMap` object with the source resource, ground control points, and mask. Allmaps uses the map ID from the path. Allmaps admins only. ' +
            manifestProcessingDescription,
          tags: ['Maps'],
          requestBody: updateMapRequestBody
        }
      }
    )
}
