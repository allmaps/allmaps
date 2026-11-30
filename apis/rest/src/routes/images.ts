import {
  createPagination,
  paginationQueryProperties,
  paginationDetail,
  ResponseError,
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
  adminDetail,
  archiveResponses,
  iiifImportDetail,
  imageImportBodySchema,
  resourceLimitSchema,
  resourceMapsQuerySchema
} from '../openapi.js'
import {
  migrateImage,
  archiveImage,
  queryImage,
  queryImageGeoreferencing,
  queryImages,
  queryRandomImagesByOrganizationIds,
  createImage,
  createImageFromUrl,
  queryMaps,
  queryImageChecksums
} from '@allmaps/api-shared/db'

const imageParams = t.Object({
  imageId: t.String({
    description: 'Allmaps image ID.',
    examples: [apiExamples.lynnImageId]
  })
})

const imagesQuerySchema = t.Object({
  georeferenced: t.Optional(
    t.Boolean({
      description:
        'Filter by the presence of a current map record. Unfinished maps also count.'
    })
  ),
  limit: resourceLimitSchema
})

const randomImagesQuerySchema = t.Object({
  georeferenced: t.Optional(
    t.Boolean({
      description:
        'Filter by the presence of a current map record. Unfinished maps also count.'
    })
  ),
  limit: t.Optional(
    t.Number({
      description:
        'Maximum sample size across the full index. Use this without organizationId.'
    })
  ),
  organizationId: t.Optional(
    t.Array(t.String(), {
      description:
        'Organization IDs to sample from. Repeat the parameter to request several organizations.'
    })
  ),
  limitPerOrganization: t.Optional(
    t.Integer({
      minimum: 1,
      description:
        'Maximum sample size per organization. Requires organizationId and defaults to 1.'
    })
  ),
  requireOrganizationManifest: t.Optional(
    t.Boolean({
      description:
        'Require a linked manifest from the same organization. Requires organizationId.'
    })
  )
})

type CreateImageBody = { url: string } | { url: string }[]

async function createImagesFromBody(db: Db, body: CreateImageBody) {
  if (Array.isArray(body)) {
    return Promise.all(body.map(({ url }) => createImageFromUrl(db, url)))
  }

  return createImageFromUrl(db, body.url)
}

export function createImagesRoutes(
  env: RestEnv,
  betterAuth: BetterAuthContext
) {
  return createElysia({ name: 'images' })
    .use(createBetterAuthPlugin(betterAuth))
    .delete(
      '/images/:imageId',
      ({ db, params, set }) => {
        setCacheControl(set, 'private-no-store')
        return archiveImage(db, params.imageId)
      },
      {
        admin: true,
        params: t.Object({
          imageId: t.String({
            description: 'Allmaps image ID.',
            examples: [apiExamples.exampleId]
          })
        }),
        detail: {
          ...adminDetail,
          summary: 'Archive an image and its maps',
          description:
            'Archive an image and all of its maps without deleting their data. Direct reads and historical annotations remain available. The next saved Editor change on the image unarchives the image and all its maps. Allmaps admins only.',
          tags: ['Images'],
          responses: archiveResponses
        }
      }
    )
    .get(
      '/images',
      async ({ request, env, db, query, set, getLimitRole }) => {
        const userRole = await getLimitRole()
        const pagination = await createPagination(
          request,
          set,
          env.BETTER_AUTH_SECRET,
          userRole,
          'images:id:v1'
        )
        return queryImages(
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
          ...imagesQuerySchema.properties,
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'Get IIIF Images',
          description:
            'List indexed IIIF image records. Use `georeferenced=false` to find images without a current map record. A current record can include unfinished georeferencing. For example, `GET /images?georeferenced=false&limit=10`.',
          tags: ['Images']
        }
      }
    )
    .get(
      '/images/random',
      async ({ env, db, query, set, getLimitRole }) => {
        const organizationIds = [...new Set(query.organizationId ?? [])]
        const hasOrganizations = organizationIds.length > 0

        if (hasOrganizations && query.limit !== undefined) {
          throw new ResponseError(
            'limit cannot be combined with organizationId',
            400
          )
        }

        if (!hasOrganizations && query.limitPerOrganization !== undefined) {
          throw new ResponseError(
            'limitPerOrganization requires organizationId',
            400
          )
        }

        if (
          !hasOrganizations &&
          query.requireOrganizationManifest !== undefined
        ) {
          throw new ResponseError(
            'requireOrganizationManifest requires organizationId',
            400
          )
        }

        const requestedLimitPerOrganization = query.limitPerOrganization ?? 1
        const requestedLimit = hasOrganizations
          ? organizationIds.length * requestedLimitPerOrganization
          : query.limit
        const userRole = needsElevatedLimitRole(requestedLimit)
          ? await getLimitRole()
          : 'public'
        setCacheControl(set, 'private-no-store')

        if (hasOrganizations) {
          const totalLimit = clampLimit(requestedLimit, userRole)
          const limitPerOrganization = Math.floor(
            totalLimit / organizationIds.length
          )

          if (limitPerOrganization < 1) {
            throw new ResponseError('Too many organizationId parameters', 400)
          }

          return queryRandomImagesByOrganizationIds(
            env.PUBLIC_REST_BASE_URL,
            db,
            {
              organizationIds,
              georeferenced: query.georeferenced,
              limitPerOrganization,
              requireOrganizationManifest: query.requireOrganizationManifest,
              userRole
            }
          )
        }

        const limit = clampLimit(query.limit, userRole)
        return queryRandom(
          limit,
          async (op, randomId, queryLimit) => {
            const images = await queryImages(
              env.PUBLIC_REST_BASE_URL,
              db,
              {
                georeferenced: query.georeferenced,
                limit: queryLimit,
                randomImageId: randomId,
                randomImageIdOp: op,
                userRole
              },
              { expectRows: false, singular: false }
            )

            return Array.isArray(images) ? images : [images]
          },
          'Images not found'
        )
      },
      {
        query: randomImagesQuerySchema,
        detail: {
          summary: 'Sample IIIF images',
          description:
            'Return a random sample of indexed images. For the full index, use `limit`, as in `GET /images/random?limit=3`. For a sample per organization, repeat `organizationId` as needed and use `limitPerOrganization`. Set `requireOrganizationManifest=true` to require a linked manifest from the same organization. Combining `limit` with `organizationId` returns `400`. For example, `GET /images/random?organizationId=669272abb8d042cf&limitPerOrganization=3&georeferenced=false&requireOrganizationManifest=true`.',
          tags: ['Images']
        }
      }
    )
    .get(
      '/images/:imageId',
      async ({ env, db, params, set, redirect }) => {
        const result = await queryImage(
          env.PUBLIC_REST_BASE_URL,
          db,
          params.imageId
        )
        if ('redirectId' in result) {
          setCacheControl(set, 'public-short')
          return redirect(
            `${env.PUBLIC_REST_BASE_URL}/images/${result.redirectId}`,
            302
          )
        }
        setCacheControl(set, 'public-medium')
        return result
      },
      {
        params: imageParams,
        detail: {
          summary: 'Get a single IIIF Image',
          description:
            'Retrieve an Allmaps image record with the IIIF Image Service URI, dimensions, and links to maps and canvases. An old image ID can return `302` to the canonical record after a move.',
          tags: ['Images']
        }
      }
    )
    .get(
      '/images/:imageId/versions',
      ({ env, db, params, set }) => {
        setCacheControl(set, 'public-medium')
        return queryImageChecksums(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          db,
          params.imageId
        )
      },
      {
        params: imageParams,
        detail: {
          summary: 'Get all versions for a single IIIF Image',
          description:
            'List versioned Annotations API URLs for georeferencing on this image, newest update first. If the image moved, the list includes history under its old IDs.',
          tags: ['Images']
        }
      }
    )
    .get(
      '/images/:imageId/georeferenced',
      async ({ db, params, set }) => {
        setCacheControl(set, 'public-short')
        return queryImageGeoreferencing(db, params.imageId)
      },
      {
        params: imageParams,
        response: t.Object(
          {
            georeferenced: t.Boolean(),
            georeferencingUpdatedAt: t.Nullable(
              t.String({
                format: 'date-time',
                description: 'Latest update to a currently published map'
              })
            ),
            mapCount: t.Integer({
              minimum: 0,
              description: 'Current unarchived maps, including unfinished maps'
            }),
            georeferencedMapCount: t.Integer({
              minimum: 0,
              description:
                'Current unarchived maps published in the Annotations API'
            })
          },
          {
            examples: [
              {
                georeferenced: true,
                mapCount: 1,
                georeferencedMapCount: 1,
                georeferencingUpdatedAt: '2023-06-22T19:43:16.987Z'
              }
            ]
          }
        ),
        detail: {
          summary: 'Check for published georeferencing for a IIIF Image',
          description:
            'Check whether the image has published georeferencing. The response counts current unarchived maps and the published subset. When there are no published maps, `georeferencingUpdatedAt` is `null`. An unknown or archived image also returns zero counts.',
          tags: ['Images']
        }
      }
    )
    .get(
      '/images/:imageId/maps',
      ({ request, env, db, params, set }) => {
        const queryParams = normalizeMapsQueryParams(request)
        setCacheControl(set, 'public-medium')
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          db,
          {
            ...queryParams,
            imageId: params.imageId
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
        params: imageParams,
        query: resourceMapsQuerySchema,
        detail: {
          summary: 'Get maps for a single IIIF Image',
          description:
            'Return all matching current georeferenced map records for the image. An image can have several maps, such as a main map and an inset. Returns `404` when no maps match.',
          tags: ['Images']
        }
      }
    )
    .get(
      '/images/:imageId/maps.geojson',
      ({ request, env, db, params, set }) => {
        const queryParams = normalizeMapsQueryParams(request)
        setCacheControl(set, 'public-medium')
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          db,
          {
            ...queryParams,
            imageId: params.imageId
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
        params: imageParams,
        query: resourceMapsQuerySchema,
        detail: {
          summary: 'Get maps for a single IIIF Image as GeoJSON',
          description:
            'Return all matching map footprints for the image as a GeoJSON `FeatureCollection`. Returns `404` when no maps match.',
          tags: ['Images']
        }
      }
    )
    .post(
      '/images',
      ({ db, body, set }) => {
        setCacheControl(set, 'private-no-store')
        return createImagesFromBody(db, body)
      },
      {
        importIiif: true,
        body: imageImportBodySchema,
        detail: {
          ...iiifImportDetail,
          summary: 'Import IIIF Image Services',
          description:
            'Import one or more IIIF Image Services. For each `url`, supply the service base URL or its `info.json` URL. A single object returns one image result. An array returns an array. Allmaps admins and collaborators only.',
          tags: ['Images']
        }
      }
    )
    .patch(
      '/images/:imageId',
      ({ db, params, body, set }) => {
        setCacheControl(set, 'private-no-store')
        return migrateImage(db, params.imageId, body.infoJsonUrl)
      },
      {
        admin: true,
        params: t.Object({
          imageId: t.String({
            description: 'Current Allmaps image ID.',
            examples: ['7a06f5f02697de35']
          })
        }),
        body: t.Object({
          infoJsonUrl: t.String({
            format: 'uri',
            description: 'Full URL of the new IIIF image service’s info.json.',
            examples: [
              'https://maps.example.org/iiif/3/atlas-sheet-007/info.json'
            ]
          })
        }),
        response: t.Object({
          id: t.String({
            description: 'Canonical Allmaps image ID after the move.',
            examples: ['66074fe40d552035']
          }),
          uri: t.String({
            description:
              'IIIF image service URI declared in the new info.json.',
            examples: ['https://maps.example.org/iiif/3/atlas-sheet-007']
          })
        }),
        detail: {
          ...adminDetail,
          summary: 'Move an Allmaps image to a new IIIF image service',
          description: [
            'Use this when the same image is published at a new IIIF service URI. The host, path, or IIIF identifier can change. Supply the current Allmaps image ID in the path and the destination’s `info.json` URL in `infoJsonUrl`.',
            'Allmaps derives the new canonical image ID from the service URI declared in that document. The move preserves current maps and canvas links. A GET request for the old image ID redirects to the new one.',
            'The images must have the same pixel width and height. A dimension mismatch or existing map history at the destination returns `409 Conflict`.'
          ].join('\n\n'),
          tags: ['Images']
        }
      }
    )
    .put(
      '/images/:imageId',
      ({ db, params, body, set }) => {
        setCacheControl(set, 'private-no-store')
        return createImage(db, params.imageId, body.url, body.resolve)
      },
      {
        params: t.Object({ imageId: t.String() }),
        body: t.Object({ url: t.String(), resolve: t.Optional(t.Boolean()) }),
        detail: {
          hide: true,
          summary: 'Create or update a single IIIF Image from a IIIF URL',
          tags: ['Images']
        }
      }
    )
}
