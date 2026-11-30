import { t } from 'elysia'
import { resourceCurrent } from '@allmaps/api-shared/db'
import type { Db } from '@allmaps/db'
import { ResponseError } from '@allmaps/api-shared'
import { sendTasks, type ImportQueue } from '@allmaps/api-shared/processing'

const checksum = t.String({ pattern: '^[0-9a-f]{16}$' })
const item = t.Object({
  url: t.String({ format: 'uri' }),
  checksum: t.Optional(checksum)
})
export const importBody = t.Union([item, t.Array(item, { minItems: 1 })])
export const verifiedImportBody = t.Object({
  url: t.String({ format: 'uri' }),
  checksum
})
export type { ImportQueue } from '@allmaps/api-shared/processing'

export async function submit(
  db: Db,
  queue: ImportQueue | undefined,
  resourceType: 'manifest' | 'image',
  body: typeof importBody.static,
  options: {
    expectedId?: string
    domains?: string[]
  } = {},
  thumbnailsEnabled = true
) {
  const items = Array.isArray(body) ? body : [body]
  for (const { url } of items) {
    const parsed = new URL(url)
    if (!['https:', 'http:'].includes(parsed.protocol))
      throw new ResponseError('Expected an HTTP URL', 400)
    if (options.domains && !options.domains.includes(parsed.hostname))
      throw new ResponseError(`Domain not allowed: ${parsed.hostname}`, 403)
  }
  if (
    options.expectedId &&
    items[0].checksum &&
    (await resourceCurrent(
      db,
      resourceType,
      options.expectedId,
      items[0].checksum,
      thumbnailsEnabled
    ))
  )
    return new Response(null, { status: 204 })
  if (!queue) throw new ResponseError('IIIF queue is unavailable', 503)
  const tasks = items.map((item) => ({
    type: 'import' as const,
    resourceType,
    ...item,
    ...options
  }))
  try {
    await sendTasks(queue, tasks)
  } catch (error) {
    console.error('IIIF queue submission failed', error)
    throw new ResponseError('IIIF queue is unavailable', 503)
  }
  return new Response(null, { status: 202 })
}
