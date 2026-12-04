import { Command } from '@commander-js/extra-typings'
import { createCliAuth, defaultApiUrl } from '../lib/auth.ts'
import { importIiifResource } from '../lib/import/import.ts'

export function importIiif() {
  return new Command('import')
    .summary('import a IIIF manifest or collection into Allmaps')
    .argument('<url>', 'URL of a IIIF manifest or collection')
    .option('--api-url <url>', 'Allmaps API URL', defaultApiUrl)
    .option('--organization <id>', 'import using organization permissions')
    .option('--state <path>', 'save progress and resume from this checkpoint')
    .option('--dry-run', 'list manifest URLs without importing them')
    .option('--concurrency <n>', 'number of parallel imports', Number, 1)
    .option('--limit <n>', 'select only the first n manifests', Number)
    .action(async (sourceUrl, options) => {
      const token = options.dryRun
        ? undefined
        : await createCliAuth(options.apiUrl).sessionToken()
      const summary = await importIiifResource({
        sourceUrl,
        apiUrl: options.apiUrl,
        organizationId: options.organization,
        statePath: options.state,
        dryRun: options.dryRun,
        concurrency: options.concurrency,
        limit: options.limit,
        token,
        onProgress(progress) {
          if (progress.type === 'discovered') {
            console.error(
              `Discovered ${progress.urls.length} ${progress.urls.length === 1 ? 'manifest' : 'manifests'}.`
            )
            if (options.dryRun) {
              for (const url of progress.urls.slice(0, options.limit))
                console.log(url)
            }
          } else {
            const detail =
              progress.result.status === 'failed'
                ? `: ${progress.result.error}`
                : ''
            console.error(`${progress.result.status} ${progress.url}${detail}`)
          }
        }
      })
      if (options.dryRun) return
      console.error(
        `Submitted ${summary.successful}, skipped ${summary.skipped}, failed ${summary.failed} of ${summary.selected} selected.`
      )
      if (summary.stopped)
        console.error(
          'Import stopped. Check your login and import permissions.'
        )
      if (summary.failed) process.exitCode = 1
    })
}
