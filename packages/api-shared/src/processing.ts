import { z } from 'zod'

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

export type ImportQueue = {
  sendBatch(messages: { body: ImportTask }[]): Promise<unknown>
}

export async function sendTasks(queue: ImportQueue, tasks: ImportTask[]) {
  for (let offset = 0; offset < tasks.length; offset += 100) {
    await queue.sendBatch(
      tasks.slice(offset, offset + 100).map((body) => ({ body }))
    )
  }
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
