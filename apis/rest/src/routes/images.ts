import {
  submit,
  importBody,
  verifiedImportBody,
  type ImportQueue
} from '../imports.js'
import { t } from 'elysia'

import type { BetterAuthContext } from '@allmaps/db/auth'
import type { RestEnv } from '@allmaps/env/rest'

import { createElysia, createBetterAuthPlugin } from '../elysia.js'
import { adminDetail, iiifImportDetail } from '../openapi.js'
import {
  migrateImage,
  archiveImage,
  queryImage,
  queryImageGeoreferencing,
  queryImages,
  queryRandomImagesByOrganizationIds,
  createImage,
  queryMaps,
  queryImageChecksums
} from '@allmaps/api-shared/db'
import {
  ResponseError,
  clampLimit,
  needsElevatedLimitRole,
  normalizeMapsQueryParams,
  queryRandom,
  setCacheControl
} from '@allmaps/api-shared'

const imagesQuerySchema = t.Object({
  georeferenced: t.Optional(t.Boolean()),
  limit: t.Optional(t.Number())
})

const randomImagesQuerySchema = t.Object({
  georeferenced: t.Optional(t.Boolean()),
  limit: t.Optional(t.Number()),
  organizationId: t.Optional(t.Array(t.String())),
  limitPerOrganization: t.Optional(t.Integer({ minimum: 1 })),
  requireOrganizationManifest: t.Optional(t.Boolean())
})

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

export function createImagesRoutes(
  env: RestEnv,
  betterAuth: BetterAuthContext,
  queue?: ImportQueue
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
        params: t.Object({ imageId: t.String() }),
        detail: {
          ...adminDetail,
          summary: 'Archive an image and its maps',
          description:
            'Archive this image and all its maps without deleting data. Historical annotations and individual REST reads remain available. The next saved editor change on this image unarchives it and all its maps.',
          tags: ['Images']
        }
      }
    )
    .get(
      '/images',
      async ({ env, db, query, set, getLimitRole }) => {
        const userRole = needsElevatedLimitRole(query.limit)
          ? await getLimitRole()
          : 'public'
        setCacheControl(
          set,
          userRole === 'public' ? 'public-short' : 'private-no-store'
        )
        return queryImages(
          env.PUBLIC_REST_BASE_URL,
          db,
          { georeferenced: query.georeferenced, limit: query.limit, userRole },
          { expectRows: false, singular: false }
        )
      },
      {
        query: imagesQuerySchema,
        detail: { summary: 'Get IIIF Images', tags: ['Images'] }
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

        const limit = clampLimit(query.limit ?? 100, userRole)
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
        detail: { summary: 'Get random IIIF Images', tags: ['Images'] }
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
        params: t.Object({ imageId: t.String() }),
        detail: { summary: 'Get a single IIIF Image', tags: ['Images'] }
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
        params: t.Object({ imageId: t.String() }),
        detail: {
          summary: 'Get all versions for a single IIIF Image',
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
        params: t.Object({ imageId: t.String() }),
        response: t.Object({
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
        }),
        detail: {
          summary: 'Check for published georeferencing for a IIIF Image',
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
        params: t.Object({ imageId: t.String() }),
        query: mapsQuerySchema,
        detail: {
          summary: 'Get maps for a single IIIF Image',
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
        params: t.Object({ imageId: t.String() }),
        query: mapsQuerySchema,
        detail: {
          summary: 'Get maps for a single IIIF Image as GeoJSON',
          tags: ['Images']
        }
      }
    )
    .post(
      '/images',
      ({ db, body, set }) => {
        setCacheControl(set, 'private-no-store')
        return submit(db, queue, 'image', body)
      },
      {
        importIiif: true,
        body: importBody,
        detail: {
          summary: 'Queue IIIF Image imports',
          tags: ['Images'],
          ...iiifImportDetail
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
      ({ db, params, body }) =>
        submit(
          db,
          queue,
          'image',
          body,
          { expectedId: params.imageId },
          env.THUMBNAILS_ENABLED
        ),
      {
        params: t.Object({ imageId: t.String() }),
        body: verifiedImportBody,
        detail: { hide: true, summary: 'Submit a verified IIIF import' }
      }
    )
    .post(
      '/images/:imageId/resolve',
      ({ db, params, body, set }) => {
        setCacheControl(set, 'private-no-store')
        return createImage(db, params.imageId, body.url, true)
      },
      {
        params: t.Object({ imageId: t.String() }),
        body: t.Object({ url: t.String() }),
        detail: {
          hide: true,
          summary: 'Create or update a single IIIF Image from a IIIF URL',
          tags: ['Images']
        }
      }
    )
}
