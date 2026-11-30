import { parseArgs } from 'node:util'
import { count } from 'drizzle-orm'
import { getPgContext, schema, type Db } from '@allmaps/db'
import { getMetadataProcessors } from '@allmaps/iiif-inspector'
import {
  httpProcessingQueue,
  sendTasks,
  type ImportQueue
} from '@allmaps/api-shared/processing'
import {
  backfillPhases,
  backfillTask,
  eligibleResources,
  selectBackfillPage,
  type BackfillOptions
} from '@allmaps/api-shared/backfill'

async function reportSelection(db: Db, options: BackfillOptions) {
  let remaining = options.limit ?? Infinity
  for (const phase of backfillPhases) {
    const where = eligibleResources(db, phase, options)
    if (!where) continue
    const table = phase === 'manifest' ? schema.manifests : schema.images
    const [row] = await db.select({ count: count() }).from(table).where(where)
    const selected = Math.min(row.count, remaining)
    console.log(phase, { eligible: row.count, selected })
    remaining -= selected
  }
}

export async function submitBackfill(
  db: Db,
  queue: ImportQueue,
  options: BackfillOptions
) {
  let accepted = 0
  for (const phase of backfillPhases) {
    let cursor = ''
    while (accepted < (options.limit ?? Infinity)) {
      const size = Math.min(100, (options.limit ?? Infinity) - accepted)
      const rows = await selectBackfillPage(db, phase, options, cursor, size)
      if (!rows.length) break
      await sendTasks(
        queue,
        rows.map((row) => backfillTask(phase, row, options))
      )
      accepted += rows.length
      cursor = rows[rows.length - 1].id
      console.log(`Queue accepted ${accepted} tasks`)
      if (rows.length < size) break
    }
  }
  return accepted
}

export async function main(args = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      kind: { type: 'string' },
      'resource-type': { type: 'string' },
      limit: { type: 'string' },
      force: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean' }
    }
  })
  if (values.help) {
    console.log(
      'iiif:backfill metadata|thumbnails|all [--kind year] [--resource-type manifest|canvas|image] [--limit N] [--force] [--dry-run]'
    )
    return
  }
  if (!process.env.DATABASE_URL)
    throw new Error('Set DATABASE_URL for the target environment')
  const mode = positionals[0]
  const target = values['resource-type']
  if (
    positionals.length !== 1 ||
    !['metadata', 'thumbnails', 'all'].includes(mode)
  )
    throw new Error('Choose metadata, thumbnails, or all')
  if (target !== undefined && !['manifest', 'canvas', 'image'].includes(target))
    throw new Error('Unknown resource type')
  if (mode === 'thumbnails' && process.env.THUMBNAILS_ENABLED !== 'true')
    throw new Error('Thumbnail processing is disabled for this environment')
  if (
    mode === 'thumbnails' &&
    (target !== undefined || values.kind !== undefined)
  )
    throw new Error('Processor filters apply to metadata')
  const limit = values.limit === undefined ? undefined : Number(values.limit)
  if (limit !== undefined && !(Number.isSafeInteger(limit) && limit > 0))
    throw new Error('Limit must be a positive integer')
  const options: BackfillOptions = {
    mode: mode as BackfillOptions['mode'],
    target: target as BackfillOptions['target'],
    kind: values.kind,
    limit,
    thumbnailsEnabled: process.env.THUMBNAILS_ENABLED === 'true',
    force: values.force ?? false
  }
  if (
    options.kind !== undefined &&
    !(['manifest', 'canvas', 'image'] as const).some(
      (type) =>
        (!options.target || options.target === type) &&
        getMetadataProcessors(type).some(
          (processor) => processor.kind === options.kind
        )
    )
  )
    throw new Error('Unknown processor for the selected resource type')
  const { db, close } = getPgContext(process.env.DATABASE_URL)
  try {
    if (values['dry-run']) return await reportSelection(db, options)
    const queue = httpProcessingQueue(process.env)
    if (!queue)
      throw new Error(
        'Configure the Cloudflare queue before submitting a backfill'
      )
    const accepted = await submitBackfill(db, queue, options)
    console.log('Total accepted', accepted)
  } finally {
    await close()
  }
}
