import {
  findMatchingSource,
  manifestProcessingTasks
} from '@allmaps/api-shared/db'
import type { Db } from '@allmaps/db'
import { ResponseError } from '@allmaps/api-shared'
import {
  batchImportTasks,
  type ProcessingQueue,
  type ProcessingTask,
  type ImportTask
} from '@allmaps/api-shared/processing'

export type { ProcessingQueue } from '@allmaps/api-shared/processing'

type ImportItem = { url: string; checksum?: string }

function parseHttpUrl(url: string) {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new ResponseError('Expected an HTTP URL', 400)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
    throw new ResponseError('Expected an HTTP URL', 400)
  return parsed
}

export async function submit(
  db: Db,
  queue: ProcessingQueue | undefined,
  resourceType: 'manifest' | 'image',
  body: ImportItem | ImportItem[],
  options: {
    expectedId?: string
    editedImage?: { uri: string; serviceUri?: string }
    domains?: string[]
  } = {}
) {
  const items = Array.isArray(body) ? body : [body]
  const tasks = items.map(({ url, checksum }): ImportTask => {
    const parsed = parseHttpUrl(url)
    if (options.domains && !options.domains.includes(parsed.hostname))
      throw new ResponseError(`Domain not allowed: ${parsed.hostname}`, 403)

    // Editor submits the exact document it checksummed. Image POSTs also accept
    // service base URLs, which need not redirect to their information document.
    if (
      resourceType === 'image' &&
      !options.expectedId &&
      !parsed.pathname.endsWith('/info.json')
    ) {
      parsed.pathname = parsed.pathname.replace(/\/$/, '') + '/info.json'
      url = parsed.href
    }
    return { type: 'import', resourceType, url, checksum, ...options }
  })
  if (
    options.expectedId &&
    items[0].checksum &&
    (await findMatchingSource(
      db,
      resourceType,
      options.expectedId,
      items[0].checksum,
      options.editedImage?.uri
    ))
  )
    return new Response(null, { status: 204 })
  let pending: ProcessingTask[] = tasks
  if (resourceType === 'manifest' && !options.expectedId && !options.domains) {
    const urls = tasks.filter((task) => !task.checksum).map((task) => task.url)
    if (urls.length)
      pending = [
        ...tasks.filter((task) => task.checksum),
        ...(await manifestProcessingTasks(db, urls))
      ]
  }
  const batches = batchImportTasks(pending)
  if (!batches.length) return new Response(null, { status: 202 })
  if (!queue) throw new ResponseError('IIIF queue is unavailable', 503)
  try {
    for (const batch of batches) await queue.sendBatch(batch)
  } catch (error) {
    console.error('IIIF queue submission failed', error)
    throw new ResponseError('IIIF queue is unavailable', 503)
  }
  return new Response(null, { status: 202 })
}
