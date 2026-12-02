import { z } from 'zod'
import { ResponseError } from './shared/errors.js'

export const importTaskSchema = z.object({
  type: z.literal('import'),
  resourceType: z.enum(['image', 'manifest']),
  url: z.url({ protocol: /^https?$/ }),
  expectedId: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional(),
  checksum: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional(),
  domains: z.array(z.string()).optional()
})

export type ImportTask = z.infer<typeof importTaskSchema>

type ImportMessage = { body: ImportTask; contentType: 'json' }

export type ImportQueue = {
  sendBatch(messages: ImportMessage[]): Promise<unknown>
}

// Cloudflare measures KB in decimal bytes and includes internal message metadata.
// https://developers.cloudflare.com/queues/platform/limits/
const maxMessageBytes = 128_000
const maxBatchBytes = 256_000
const maxBatchMessages = 100
const metadataBytesPerMessage = 100
const encoder = new TextEncoder()

export function batchImportTasks(tasks: ImportTask[]) {
  const batches: ImportMessage[][] = []
  let batch: ImportMessage[] = []
  let batchBytes = 0

  for (const body of tasks) {
    const bytes =
      encoder.encode(JSON.stringify(body)).byteLength + metadataBytesPerMessage
    if (bytes > maxMessageBytes)
      throw new ResponseError('An IIIF import message exceeds 128 KB', 413)

    if (
      batch.length === maxBatchMessages ||
      batchBytes + bytes > maxBatchBytes
    ) {
      batches.push(batch)
      batch = []
      batchBytes = 0
    }

    batch.push({ body, contentType: 'json' })
    batchBytes += bytes
  }

  if (batch.length) batches.push(batch)
  return batches
}

// Node API runners publish through the Cloudflare HTTP API.
export function httpProcessingQueue(
  environment: Record<string, string | undefined>
): ImportQueue | undefined {
  const {
    CLOUDFLARE_ACCOUNT_ID: accountId,
    IIIF_QUEUE_ID: queueId,
    IIIF_QUEUE_TOKEN: token
  } = environment
  if (!queueId && !token) return
  if (!accountId || !queueId || !token)
    throw new Error(
      'Set CLOUDFLARE_ACCOUNT_ID, IIIF_QUEUE_ID and IIIF_QUEUE_TOKEN together'
    )
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/queues/${encodeURIComponent(queueId)}/messages/batch`
  return {
    async sendBatch(messages) {
      const response = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          messages: messages.map(({ body }) => ({ body, content_type: 'json' }))
        })
      })
      if (
        !response.ok ||
        !((await response.json()) as { success?: boolean }).success
      )
        throw new Error(
          `Cloudflare queue rejected the batch (HTTP ${response.status})`
        )
    }
  }
}
