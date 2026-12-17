import { command, getRequestEvent } from '$app/server'
import { error } from '@sveltejs/kit'
import { z } from 'zod'
import { restFetch } from '$lib/server/rest.js'
import { IIIF_BATCH_SIZE, isResourceUrl } from './iiif-import.js'

const batch = z.object({
  organizationId: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional(),
  resource: z.enum(['manifests', 'images']),
  urls: z.array(z.string().refine(isResourceUrl)).min(1).max(IIIF_BATCH_SIZE)
})

export const importIiif = command(
  batch,
  async ({ organizationId, resource, urls }) => {
    const session = await getRequestEvent().locals.getConsoleSession()
    if (!session?.user) error(401, 'Sign in to import IIIF resources.')
    // REST checks the session's role, membership, plan and allowed domains.
    const scope = organizationId ? '/organizations/' + organizationId : ''
    await restFetch(scope + '/' + resource, {
      method: 'POST',
      json: urls.map((url) => ({ url }))
    })
    return urls.length
  }
)
