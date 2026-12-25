import { z } from 'zod'

import { discoverManifestUrls } from './discovery.ts'
import { accepted, HttpError, httpUrl, requestJson } from './http.ts'
import { readState } from './state.ts'
import type { HttpOptions } from './http.ts'
import type { ImportResult } from './state.ts'

export { discoverManifestUrls } from './discovery.ts'

export type ImportProgress =
  | { type: 'discovered'; urls: string[] }
  | {
      type: 'manifest'
      url: string
      result: ImportResult | { status: 'skipped' }
    }

export type ImportOptions = HttpOptions & {
  collectionUrl: string
  apiUrl: string
  cookie?: string
  statePath?: string
  dryRun?: boolean
  batchSize?: number
  concurrency?: number
  limit?: number
  onProgress?: (progress: ImportProgress) => void
}

export type ImportSummary = {
  discovered: number
  selected: number
  accepted: number
  successful: number
  skipped: number
  failed: number
  stopped: boolean
}

const responseSchema = z.object({
  id: z.string().min(1),
  uri: z.string().url()
})

export function redactError(error: unknown, cookie?: string) {
  let message = error instanceof Error ? error.message : String(error)
  if (cookie) {
    const secrets = [
      cookie,
      ...cookie
        .split(';')
        .map((part) => part.slice(part.indexOf('=') + 1).trim())
    ]
    for (const secret of secrets.filter(Boolean)) {
      message = message.replaceAll(secret, '[redacted]')
    }
  }
  return message
}

export async function importCollection(
  options: ImportOptions
): Promise<ImportSummary> {
  const collectionUrl = httpUrl(options.collectionUrl)
  const apiUrl = httpUrl(options.apiUrl).replace(/\/+$/, '')
  if (new URL(apiUrl).search || new URL(apiUrl).hash) {
    throw new Error('API URL must not contain a query or fragment')
  }
  const batchSize = options.batchSize ?? 100
  const concurrency = options.concurrency ?? 1
  for (const [name, value] of [
    ['concurrency', concurrency],
    ['batch-size', batchSize],
    ['limit', options.limit]
  ] as const) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
      throw new Error(`${name} must be a positive integer`)
    }
  }
  if (!options.dryRun && !options.cookie?.trim()) {
    throw new Error(
      'Set ALLMAPS_SESSION_COOKIE to your admin session Cookie header'
    )
  }

  const statePath = options.statePath ?? './allmaps-import-state.jsonl'
  const state = options.dryRun
    ? undefined
    : await readState(statePath, collectionUrl, apiUrl)
  const urls = await discoverManifestUrls(collectionUrl, options)
  options.onProgress?.({ type: 'discovered', urls })
  const selected =
    options.limit === undefined ? urls : urls.slice(0, options.limit)
  const summary: ImportSummary = {
    discovered: urls.length,
    selected: selected.length,
    accepted: 0,
    successful: 0,
    skipped: 0,
    failed: 0,
    stopped: false
  }
  if (options.dryRun || !state) return summary

  const pending = selected.filter((url) => {
    if (!state.completed.has(url)) return true
    summary.skipped++
    options.onProgress?.({
      type: 'manifest',
      url,
      result: { status: 'skipped' }
    })
    return false
  })

  // Serialize appends across concurrent requests.
  let checkpoint = Promise.resolve()
  let cursor = 0
  let fatalError: unknown
  async function worker() {
    while (!summary.stopped && cursor < pending.length) {
      const batch = pending.slice(cursor, cursor + batchSize)
      cursor += batchSize
      const items = batch.map((url) => ({ url }))
      let result: ImportResult
      try {
        const response = await requestJson(
          `${apiUrl}/manifests`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Cookie: options.cookie!
            },
            body: JSON.stringify(items.length === 1 ? items[0] : items)
          },
          options
        )
        if (response === accepted) {
          result = { status: 'accepted' }
          summary.accepted += batch.length
        } else {
          if (batch.length !== 1)
            throw new Error('Expected HTTP 202 for a manifest batch')
          const { id, uri } = responseSchema.parse(response)
          result = { status: 'success', id, uri }
          summary.successful++
        }
      } catch (error) {
        result = { status: 'failed', error: redactError(error, options.cookie) }
        summary.failed += batch.length
        if (error instanceof HttpError && [401, 403].includes(error.status)) {
          summary.stopped = true
        }
      }
      try {
        checkpoint = checkpoint.then(() => state!.append(batch, result))
        await checkpoint
        for (const url of batch)
          options.onProgress?.({ type: 'manifest', url, result })
      } catch (error) {
        summary.stopped = true
        fatalError ??= error
      }
    }
  }

  await Promise.all(
    Array.from(
      { length: Math.min(concurrency, Math.ceil(pending.length / batchSize)) },
      () =>
        worker().catch((error: unknown) => {
          summary.stopped = true
          fatalError ??= error
        })
    )
  )
  if (fatalError) throw fatalError
  return summary
}
