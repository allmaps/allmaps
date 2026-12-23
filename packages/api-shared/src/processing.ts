import { GeoreferencedMapSchema } from '@allmaps/annotation'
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
  editedImage: z
    .object({
      uri: z.url({ protocol: /^https?$/ }),
      serviceUri: z.url({ protocol: /^https?$/ }).optional()
    })
    .optional(),
  domains: z.array(z.string()).optional()
})

export type ImportTask = z.infer<typeof importTaskSchema>

export const thumbnailTaskSchema = z.object({
  type: z.literal('thumbnail'),
  imageId: z.string().regex(/^[0-9a-f]{16}$/)
})
export type ThumbnailTask = z.infer<typeof thumbnailTaskSchema>
export const mapProcessors = {
  analysis: { version: 3, quietSeconds: 60 },
  prominentColors: { version: 1, quietSeconds: 120 }
} as const

export const mapColorsTaskSchema = z.object({
  type: z.literal('map-colors'),
  imageId: z.string().regex(/^[0-9a-f]{16}$/),
  maps: z
    .array(
      z.object({
        mapId: z.string().min(1),
        inputChecksum: z.string().regex(/^[0-9a-f]{32}$/)
      })
    )
    .min(1)
    .max(8)
})
export type MapColorsTask = z.infer<typeof mapColorsTaskSchema>

const mapAnalysisTaskSchema = z.object({
  type: z.literal('map-analysis'),
  imageId: z.string().regex(/^[0-9a-f]{16}$/),
  mapId: z.string().min(1),
  checksum: z.string().regex(/^[0-9a-f]{16}$/),
  backfillMapVersion: z.int().optional()
})
export type MapAnalysisTask = z.infer<typeof mapAnalysisTaskSchema>

const uploadMapsSchema = z.array(GeoreferencedMapSchema).min(1)

export const processingTaskSchema = z.discriminatedUnion('type', [
  importTaskSchema,
  z.object({
    type: z.literal('replace-maps'),
    maps: uploadMapsSchema
  }),
  z.object({
    type: z.literal('save-maps-if-empty'),
    maps: uploadMapsSchema
  }),
  thumbnailTaskSchema,
  mapColorsTaskSchema,
  mapAnalysisTaskSchema,
  z.object({
    type: z.literal('scan-manifest'),
    manifestId: z.string().regex(/^[0-9a-f]{16}$/),
    checksum: z.string().regex(/^[0-9a-f]{16}$/)
  }),
  z.object({
    type: z.literal('metadata'),
    manifestId: z.string().regex(/^[0-9a-f]{16}$/),
    kind: z.literal('year')
  })
])
export type ProcessingTask = z.infer<typeof processingTaskSchema>

type ProcessingMessage<T> = {
  body: T
  contentType: 'json'
  delaySeconds?: number
}

export type ProcessingQueue<T extends ProcessingTask = ProcessingTask> = {
  sendBatch(messages: ProcessingMessage<T>[]): Promise<unknown>
}

export type ProcessingLane = 'interactive' | 'bulk'
export type ProcessingQueues = Record<ProcessingLane, ProcessingQueue>

export type ImportQueue = ProcessingQueue<ImportTask>

// Cloudflare measures KB in decimal bytes and includes internal message metadata.
// https://developers.cloudflare.com/queues/platform/limits/
const maxMessageBytes = 128_000
const maxBatchBytes = 256_000
const maxBatchMessages = 100
const metadataBytesPerMessage = 100
const encoder = new TextEncoder()

export function batchImportTasks<T extends ProcessingTask>(tasks: T[]) {
  const batches: ProcessingMessage<T>[][] = []
  let batch: ProcessingMessage<T>[] = []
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
  environment: Record<string, string | undefined>,
  lane: ProcessingLane
): ProcessingQueue | undefined {
  const { CLOUDFLARE_ACCOUNT_ID: accountId, IIIF_QUEUE_TOKEN: token } =
    environment
  const key = lane === 'bulk' ? 'BULK_QUEUE_ID' : 'INTERACTIVE_QUEUE_ID'
  const queueId = environment[key]
  if (!queueId && !token) return
  if (!accountId || !queueId || !token)
    throw new Error(
      `Set CLOUDFLARE_ACCOUNT_ID, ${key} and IIIF_QUEUE_TOKEN together`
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
          messages: messages.map(({ body, delaySeconds }) => ({
            body,
            content_type: 'json',
            delay_seconds: delaySeconds
          }))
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
