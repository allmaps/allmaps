import { enqueueMapAnalysis } from '@allmaps/api-shared/map-analysis'
import { setCacheControl } from '@allmaps/api-shared'
import {
  thumbnailTaskSchema,
  type ProcessingQueues
} from '@allmaps/api-shared/processing'
import { matchesServiceAuthorization } from '@allmaps/api-shared/service-auth'
import { createElysia, error } from '../elysia.js'

export function createMapProcessingRoute(
  process: 'thumbnails' | 'map-analysis',
  queues?: ProcessingQueues
) {
  return createElysia({ name: 'internal-' + process }).post(
    `/internal/${process}/:imageId`,
    async ({ db, env, params, request, set }) => {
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
      const imageId = thumbnailTaskSchema.shape.imageId.safeParse(
        params.imageId
      )
      if (!imageId.success) return error(400, 'Invalid Allmaps image ID')
      const queue =
        request.headers.get('X-Allmaps-Processing') === 'bulk'
          ? queues?.bulk
          : queues?.interactive
      if (!queue) return error(503, 'Processing queue is unavailable')
      try {
        if (process === 'map-analysis')
          await enqueueMapAnalysis(db, queue, { imageId: imageId.data })
        else
          await queue.sendBatch([
            {
              body: { type: 'thumbnail', imageId: imageId.data },
              contentType: 'json'
            }
          ])
      } catch (cause) {
        console.error(`${process} queue submission failed`, cause)
        return error(503, 'Processing queue is unavailable')
      }
      return new Response(null, { status: 202 })
    },
    { parse: 'none', detail: { hide: true } }
  )
}
