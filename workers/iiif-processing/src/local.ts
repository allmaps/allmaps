import type { ProcessingTask } from '@allmaps/api-shared/processing'
import worker from './worker.js'

export { IiifProcessing } from './worker.js'

// Only the local dev command uses this entry point.
export default {
  ...worker,
  async fetch(request: Request, env) {
    const url = new URL(request.url)
    if (url.hostname !== '127.0.0.1' || url.pathname !== '/__dev/iiif-queue')
      return new Response(null, { status: 404 })
    if (request.method !== 'POST')
      return new Response(null, { status: 405, headers: { Allow: 'POST' } })
    if (request.headers.has('Origin'))
      return new Response(null, { status: 403 })
    if (request.headers.get('Content-Type') !== 'application/json')
      return new Response(null, { status: 415 })

    const messages = await request.json<MessageSendRequest<ProcessingTask>[]>()
    await env.IIIF_QUEUE.sendBatch(messages)
    return new Response(null, { status: 204 })
  }
} satisfies ExportedHandler<Env, ProcessingTask>
