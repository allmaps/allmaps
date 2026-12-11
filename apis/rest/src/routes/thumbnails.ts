import { setCacheControl } from '@allmaps/api-shared'
import {
  thumbnailTaskSchema,
  type ProcessingQueue
} from '@allmaps/api-shared/processing'
import { matchesServiceAuthorization } from '@allmaps/api-shared/service-auth'
import { createElysia, error } from '../elysia.js'

export function createThumbnailRoutes(queue?: ProcessingQueue) {
  return createElysia({ name: 'internal-thumbnails' }).post(
    '/internal/thumbnails/:imageId',
    async ({ env, params, request, set }) => {
      setCacheControl(set, 'private-no-store')
      if (!env.LIVE_IMPORT_SECRET)
        return error(503, 'Live authentication is unavailable')
      if (
        !matchesServiceAuthorization(
          request.headers.get('authorization'),
          env.LIVE_IMPORT_SECRET
        )
      )
        return error(401, 'Unauthorized')
      const task = thumbnailTaskSchema.safeParse({
        type: 'thumbnail',
        imageId: params.imageId
      })
      if (!task.success) return error(400, 'Invalid Allmaps image ID')
      if (!queue) return error(503, 'IIIF queue is unavailable')
      try {
        await queue.sendBatch([{ body: task.data, contentType: 'json' }])
      } catch (cause) {
        console.error('Thumbnail queue submission failed', cause)
        return error(503, 'IIIF queue is unavailable')
      }
      return new Response(null, { status: 202 })
    },
    { parse: 'none', detail: { hide: true } }
  )
}
