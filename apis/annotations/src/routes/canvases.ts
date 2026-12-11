import { apiExamples, mapsQuerySchema } from '@allmaps/api-shared/elysia'
import { t } from 'elysia'

import { queryMaps } from '@allmaps/api-shared/db'
import { setCacheControl } from '@allmaps/api-shared'

import type { BetterAuthContext } from '@allmaps/db/auth'
import type { AnnotationsEnv } from '@allmaps/env/annotations'

import { createElysia, createBetterAuthPlugin } from '../elysia.js'
import { readAnnotationQuery } from '../query.js'

export function createCanvasesRoutes(
  env: AnnotationsEnv,
  betterAuth: BetterAuthContext
) {
  return createElysia({ name: 'canvases' })
    .use(createBetterAuthPlugin(betterAuth))
    .get(
      '/canvases/:canvasId',
      async ({ request, env, db, params, set, getLimitRole }) => {
        const { filters, userRole } = await readAnnotationQuery(
          request,
          getLimitRole
        )
        setCacheControl(
          set,
          userRole === 'public' ? 'public-medium' : 'private-no-store'
        )
        return queryMaps(
          env.PUBLIC_ANNOTATIONS_BASE_URL,
          env.PUBLIC_THUMBNAILS_BASE_URL,
          db,
          { ...filters, userRole, canvasId: params.canvasId },
          {
            id: request.url,
            format: 'annotation',
            excludeArchived: true,
            expectIiifResource: true,
            singular: false,
            resultScope: filters.limit === undefined ? 'complete' : 'bounded'
          }
        )
      },
      {
        params: t.Object({
          canvasId: t.String({
            description: 'Allmaps canvas ID.',
            examples: [apiExamples.lynnCanvasId]
          })
        }),
        query: mapsQuerySchema,
        detail: {
          summary: 'Get annotations for a IIIF canvas',
          description:
            'Return an `AnnotationPage` for the maps on images linked to this IIIF Canvas. By default, the response contains all matching current annotations. Use `limit` to cap the result. A known canvas with no matching maps returns an empty page.',
          tags: ['Canvases']
        }
      }
    )
}
