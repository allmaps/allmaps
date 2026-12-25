import { apiExamples, mapsQuerySchema } from '@allmaps/api-shared/elysia'
import { canonicalImageId, queryMaps } from '@allmaps/api-shared/db'
import { setCacheControl } from '@allmaps/api-shared'

import type { BetterAuthContext } from '@allmaps/db/auth'
import type { AnnotationsEnv } from '@allmaps/env/annotations'

import { createElysia, createBetterAuthPlugin, RegExpRoute } from '../elysia.js'
import { readAnnotationQuery } from '../query.js'

// Matches: imageId  OR  imageId@imageChecksum  OR  imageId.geojson etc.
const imageRoute = new RegExpRoute<{
  imageId: string
  imageChecksum?: string
  ext?: string
}>(
  'imageId',
  /^(?<imageId>[0-9a-f]+)(@(?<imageChecksum>[0-9a-f]+))?(\.(?<ext>\w+))?$/,
  {
    description:
      'Allmaps image ID with an optional @version and .geojson suffix.',
    examples: [apiExamples.lynnImageId, `${apiExamples.lynnImageId}.geojson`]
  }
)

export function createImagesRoutes(
  env: AnnotationsEnv,
  betterAuth: BetterAuthContext
) {
  return createElysia({ name: 'images' })
    .use(createBetterAuthPlugin(betterAuth))
    .get(
      `/images/${imageRoute.path}`,
      async ({ request, env, db, params, set, getLimitRole, redirect }) => {
        const { imageId, imageChecksum, ext } = imageRoute.parse(params)
        const { filters, userRole } = await readAnnotationQuery(
          request,
          getLimitRole
        )
        if (!imageChecksum) {
          const canonicalId = await canonicalImageId(db, imageId)
          if (canonicalId !== imageId) {
            const suffix = ext ? `.${ext}` : ''
            const { search } = new URL(request.url)
            return redirect(
              `${env.PUBLIC_ANNOTATIONS_BASE_URL}/images/${canonicalId}${suffix}${search}`,
              302
            )
          }
        }
        setCacheControl(
          set,
          userRole === 'public' ? 'public-medium' : 'private-no-store'
        )
        const format = ext === 'geojson' ? 'geojson' : 'annotation'
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          env.PUBLIC_THUMBNAILS_BASE_URL,
          db,
          {
            ...filters,
            userRole,
            imageId,
            ...(imageChecksum ? { imageChecksum } : {})
          },
          {
            id: request.url,
            format,
            excludeArchived: true,
            expectIiifResource: true,
            singular: false,
            resultScope: filters.limit === undefined ? 'complete' : 'bounded'
          }
        )
      },
      {
        params: imageRoute.params,
        query: mapsQuerySchema,
        detail: {
          summary: 'Get annotations for a IIIF image',
          description:
            'Return an `AnnotationPage` for maps on a IIIF image. By default, the response contains all matching current annotations. Add `limit` to cap the result or `.geojson` to get a GeoJSON `FeatureCollection` of map footprints. Image aliases return a `302` redirect to the canonical image, preserving the query string and `.geojson` suffix. Use `@{version}` with an image version from the REST API’s image versions endpoint to retrieve a snapshot without redirecting. A known image with no matching maps returns an empty collection. For example, `GET /images/49a3f72c4b4dd342.geojson`.',
          tags: ['Images']
        }
      }
    )
}
