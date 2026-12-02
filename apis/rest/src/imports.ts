import { t } from 'elysia'
import { findFreshSource } from '@allmaps/api-shared/db'
import type { Db } from '@allmaps/db'
import { ResponseError } from '@allmaps/api-shared'
import { sendTasks, type ImportQueue } from '@allmaps/api-shared/processing'

import { checksumSchema } from './openapi.js'

export const verifiedImportBody = t.Object({
  url: t.String({ format: 'uri' }),
  checksum: checksumSchema
})
export type { ImportQueue } from '@allmaps/api-shared/processing'

type ImportItem = { url: string; checksum?: string }

export async function submit(
  db: Db,
  queue: ImportQueue | undefined,
  resourceType: 'manifest' | 'image',
  body: ImportItem | ImportItem[],
  options: {
    expectedId?: string
    domains?: string[]
  } = {}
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
    (await findFreshSource(
      db,
      resourceType,
      options.expectedId,
      items[0].checksum
    ))
  )
    return new Response(null, { status: 204 })
  if (!queue) throw new ResponseError('IIIF queue is unavailable', 503)
  const tasks = items.map(({ url, checksum }) => ({
    type: 'import' as const,
    resourceType,
    url,
    checksum,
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
