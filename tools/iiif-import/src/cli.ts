#!/usr/bin/env node

import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'

import { importCollection, redactError } from './import.ts'
import type { ImportOptions } from './import.ts'

const help = `Usage: pnpm --filter @allmaps/iiif-import run import <collection-url> --api-url <url> [options]

  --api-url <url>      REST API base URL (required)
  --state <path>       Resume checkpoint (default: ./allmaps-import-state.jsonl)
  --dry-run           List manifest URLs without importing or writing files
  --batch-size <n>    Manifests per request (default: 100)
  --concurrency <n>   Parallel batch requests (default: 1)
  --limit <n>         Import only the first n discovered manifest URLs
  --help              Show this help

Authentication: set ALLMAPS_SESSION_COOKIE to the complete Cookie header
from a browser request made while logged in as an Allmaps admin.
`

export function parseArguments(args: string[]): ImportOptions | undefined {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      'api-url': { type: 'string' },
      state: { type: 'string' },
      'dry-run': { type: 'boolean' },
      'batch-size': { type: 'string' },
      concurrency: { type: 'string' },
      limit: { type: 'string' },
      help: { type: 'boolean' }
    }
  })
  if (values.help) return undefined
  if (positionals.length !== 1 || !values['api-url']) {
    throw new Error(
      'Provide one collection URL and --api-url. Use --help for usage.'
    )
  }
  return {
    collectionUrl: positionals[0],
    apiUrl: values['api-url'],
    statePath: values.state,
    dryRun: values['dry-run'],
    batchSize:
      values['batch-size'] === undefined
        ? undefined
        : Number(values['batch-size']),
    concurrency:
      values.concurrency === undefined ? undefined : Number(values.concurrency),
    limit: values.limit === undefined ? undefined : Number(values.limit)
  }
}

async function main() {
  const options = parseArguments(process.argv.slice(2))
  if (!options) {
    console.log(help)
    return
  }
  const cookie = process.env.ALLMAPS_SESSION_COOKIE
  let completed = 0
  const summary = await importCollection({
    ...options,
    cookie,
    onProgress(progress) {
      if (progress.type === 'discovered') {
        console.error(`Discovered ${progress.urls.length} manifests`)
        if (options.dryRun) {
          for (const url of progress.urls.slice(0, options.limit))
            console.log(url)
        }
      } else {
        completed++
        const detail =
          progress.result.status === 'failed'
            ? `: ${progress.result.error}`
            : ''
        console.error(
          `${completed}: ${progress.result.status} ${progress.url}${detail}`
        )
      }
    }
  })
  console.error(
    `Selected ${summary.selected} of ${summary.discovered}; accepted ${summary.accepted}, successful ${summary.successful}, skipped ${summary.skipped}, failed ${summary.failed}`
  )
  if (summary.stopped)
    console.error('Import stopped. Fix the error and rerun to resume.')
  if (summary.failed || summary.stopped) process.exitCode = 1
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error: unknown) => {
    console.error(redactError(error, process.env.ALLMAPS_SESSION_COOKIE))
    process.exitCode = 1
  })
}
