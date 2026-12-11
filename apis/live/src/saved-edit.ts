import { generateId } from '@allmaps/id'
import { serviceBaseUrl } from '@allmaps/api-shared/service-auth'
import type { LiveEnv } from '@allmaps/env/live'
import { z } from 'zod'

const resource = z.object({
  uri: z.url({ protocol: /^https?$/ }).max(8192),
  checksum: z.string().regex(/^[0-9a-f]{16}$/)
})
const sources = z.object({
  image: resource,
  manifest: resource
    .extend({
      serviceUri: z
        .url({ protocol: /^https?$/ })
        .max(8192)
        .optional()
    })
    .optional()
})

export type PublishEdit = (imageId: string, source: unknown) => Promise<void>

export function createSavedEditPublisher(
  env: Pick<LiveEnv, 'PUBLIC_REST_BASE_URL' | 'LIVE_IMPORT_SECRET'>,
  send: (request: Request) => Promise<Response> = fetch
): PublishEdit {
  return async (imageId, source) => {
    const parsed = sources.safeParse(source)
    if (
      !parsed.success ||
      (await generateId(parsed.data.image.uri)) !== imageId
    )
      return
    const base = serviceBaseUrl(env.PUBLIC_REST_BASE_URL)
    if (!base || !env.LIVE_IMPORT_SECRET)
      throw new Error('Editor import service is not configured')
    const url = new URL(
      `internal/iiif/imports/${imageId}`,
      base.href.replace(/\/?$/, '/')
    )
    for (const type of ['image', 'manifest'] as const) {
      const hint = parsed.data[type]
      if (!hint) continue
      const response = await send(
        new Request(url, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(30000),
          headers: {
            authorization: `Bearer ${env.LIVE_IMPORT_SECRET}`,
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            type,
            ...hint,
            imageUri: parsed.data.image.uri
          })
        })
      )
      if (!response.ok)
        throw new Error(`IIIF import request failed (HTTP ${response.status})`)
    }
  }
}
