import { z } from 'zod'

import { discoverManifestUrls } from './discovery.ts'
import { HttpError, httpUrl, requestJson } from './http.ts'
import { readState, writeState } from './state.ts'
import type { HttpOptions } from './http.ts'
import type { ImportResult } from './state.ts'

import { normalizeApiUrl } from '../auth.ts'

export type ImportProgress =
  | { type: 'discovered'; urls: string[] }
  | {
      type: 'manifest'
      url: string
      result: ImportResult | { status: 'skipped' }
    }

export type ImportOptions = HttpOptions & {
  sourceUrl: string
  apiUrl: string
  token?: string
  organizationId?: string
  statePath?: string
  dryRun?: boolean
  concurrency?: number
  limit?: number
  onProgress?: (progress: ImportProgress) => void
}

export type ImportSummary = {
  discovered: number
  selected: number
  successful: number
  skipped: number
  failed: number
  stopped: boolean
}

const responseSchema = z.object({
  id: z.string().min(1),
  uri: z.string().url()
})

export async function importIiifResource(
  options: ImportOptions
): Promise<ImportSummary> {
  const sourceUrl = httpUrl(options.sourceUrl)
  const apiUrl = normalizeApiUrl(options.apiUrl)
  const { organizationId, token, statePath } = options
  if (
    organizationId !== undefined &&
    !/^[a-zA-Z0-9_-]+$/.test(organizationId)
  ) {
    throw new Error('Invalid organization ID')
  }
  const endpoint = organizationId
    ? `${apiUrl}/organizations/${organizationId}/manifests`
    : `${apiUrl}/manifests`
  const concurrency = options.concurrency ?? 1
  for (const [name, value] of [
    ['concurrency', concurrency],
    ['limit', options.limit]
  ] as const) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
      throw new Error(`${name} must be a positive integer`)
    }
  }
  if (!options.dryRun && !token) {
    throw new Error('You are not signed in. Run allmaps login first.')
  }

  const state =
    statePath && !options.dryRun
      ? await readState(statePath, sourceUrl, apiUrl, organizationId)
      : undefined
  const urls = await discoverManifestUrls(sourceUrl, options)
  options.onProgress?.({ type: 'discovered', urls })
  const selected =
    options.limit === undefined ? urls : urls.slice(0, options.limit)
  const summary: ImportSummary = {
    discovered: urls.length,
    selected: selected.length,
    successful: 0,
    skipped: 0,
    failed: 0,
    stopped: false
  }
  if (options.dryRun) return summary

  // Serialize checkpoint updates even when HTTP requests run concurrently.
  let checkpoint = Promise.resolve()
  function save(url: string, result: ImportResult) {
    if (!state || !statePath) return
    checkpoint = checkpoint.then(async () => {
      state.results[url] = result
      await writeState(statePath, state)
    })
    return checkpoint
  }

  let cursor = 0
  let fatalError: unknown
  async function worker() {
    while (!summary.stopped && cursor < selected.length) {
      const url = selected[cursor++]
      const previous = state?.results[url]?.status
      if (previous === 'success' || previous === 'queued') {
        summary.skipped++
        options.onProgress?.({
          type: 'manifest',
          url,
          result: { status: 'skipped' }
        })
        continue
      }

      let result: ImportResult
      try {
        const response = await requestJson(
          endpoint,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ url })
          },
          options
        )
        if (response === undefined) result = { status: 'queued' }
        else result = { status: 'success', ...responseSchema.parse(response) }
        summary.successful++
      } catch (error) {
        result = {
          status: 'failed',
          error: error instanceof Error ? error.message : String(error)
        }
        summary.failed++
        if (error instanceof HttpError && [401, 403].includes(error.status)) {
          summary.stopped = true
        }
      }
      try {
        await save(url, result)
        options.onProgress?.({ type: 'manifest', url, result })
      } catch (error) {
        summary.stopped = true
        fatalError ??= error
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, selected.length) }, () =>
      worker().catch((error: unknown) => {
        summary.stopped = true
        fatalError ??= error
      })
    )
  )
  if (fatalError) throw fatalError
  return summary
}
