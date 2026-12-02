import {
  processingTaskSchema,
  type ProcessingTask
} from '@allmaps/api-shared/processing'
import worker, { IiifProcessing as HostedIiifProcessing } from './worker.js'

export class IiifProcessing extends HostedIiifProcessing {
  protected override readonly thumbnailsEnabled = false
}

// Only the local dev command uses this entry point.
export default {
  ...worker,
  async fetch(request: Request, env: Cloudflare.DevEnv) {
    const url = new URL(request.url)
    if (url.hostname !== '127.0.0.1' || url.pathname !== '/__dev/iiif-queue')
      return new Response(null, { status: 404 })
    if (request.method !== 'POST')
      return new Response(null, { status: 405, headers: { Allow: 'POST' } })
    if (request.headers.has('Origin'))
      return new Response(null, { status: 403 })
    if (request.headers.get('Content-Type') !== 'application/json')
      return new Response(null, { status: 415 })

    const messages: unknown = await request.json().catch(() => undefined)
    if (
      !Array.isArray(messages) ||
      messages.length === 0 ||
      messages.length > 100 ||
      !messages.every(
        (message) => processingTaskSchema.safeParse(message?.body).success
      )
    )
      return new Response(
        'Expected a batch of 1–100 IIIF processing messages',
        {
          status: 400
        }
      )
    await env.IIIF_QUEUE.sendBatch(messages)
    return new Response(null, { status: 204 })
  }
} satisfies ExportedHandler<Cloudflare.DevEnv, ProcessingTask>
