import { expect, it, vi } from 'vitest'
import {
  httpProcessingQueue,
  sendTasks,
  type ProcessingTask
} from '@allmaps/api-shared/processing'
import { localProcessingQueue } from '../../../tools/apis/src/local-queue.ts'
import localWorker from '../../../workers/iiif-processing/src/local.ts'
import worker from '../../../workers/iiif-processing/src/worker.ts'

vi.mock('cloudflare:workers', () => ({ WorkflowEntrypoint: class {} }))
vi.mock('cloudflare:workflows', () => ({ NonRetryableError: Error }))

it('acknowledges running workflows on redelivery and retries failed starts', async () => {
  const messages = ['new', 'already-started', 'failed'].map((id) => ({
    id,
    body: { type: 'thumbnail', imageId: id },
    ack: vi.fn(),
    retry: vi.fn()
  }))
  const createBatch = vi.fn(async () => ({
    errors: [
      { id: 'already-started', code: 10405 },
      { id: 'failed', code: 10000 }
    ]
  }))
  await worker.queue(
    { messages } as unknown as MessageBatch<ProcessingTask>,
    { PROCESS: { createBatch } } as unknown as Env
  )
  expect(createBatch).toHaveBeenCalledExactlyOnceWith({
    instances: messages.map(({ id, body }) => ({ id, params: body }))
  })
  expect(messages.map((message) => message.ack.mock.calls.length)).toEqual([
    1, 1, 0
  ])
  expect(messages.map((message) => message.retry.mock.calls.length)).toEqual([
    0, 0, 1
  ])
})

it('sends Live and backfill tasks as JSON batches to the configured queue', async () => {
  const queue = httpProcessingQueue({
    CLOUDFLARE_ACCOUNT_ID: 'account',
    IIIF_QUEUE_ID: 'queue',
    IIIF_QUEUE_TOKEN: 'test-token'
  })!
  const fetchFn = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ success: true }))
  const tasks: ProcessingTask[] = Array.from({ length: 101 }, (_, id) => ({
    type: 'thumbnail',
    imageId: String(id)
  }))
  try {
    await sendTasks(queue, tasks)
    expect(fetchFn).toHaveBeenCalledTimes(2)
    for (const [index, [url, init]] of fetchFn.mock.calls.entries()) {
      expect(url).toBe(
        'https://api.cloudflare.com/client/v4/accounts/account/queues/queue/messages/batch'
      )
      expect(JSON.parse(String(init?.body)).messages).toEqual(
        tasks
          .slice(index * 100, index * 100 + 100)
          .map((body) => ({ body, content_type: 'json' }))
      )
    }
    fetchFn.mockResolvedValueOnce(Response.json({ success: false }))
    await expect(sendTasks(queue, [tasks[0]])).rejects.toThrow('rejected')
  } finally {
    fetchFn.mockRestore()
  }
})

it('forwards a local import batch and propagates an unavailable queue', async () => {
  const env = { IIIF_QUEUE: { sendBatch: vi.fn() } }
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation((url, init) =>
      localWorker.fetch(new Request(url, init), env as unknown as Env)
    )
  const task: ProcessingTask = {
    type: 'import',
    resourceType: 'manifest',
    url: 'https://publisher.example/manifest',
    checksum: '0123456789abcdef'
  }
  try {
    await sendTasks(localProcessingQueue, [task])
    expect(env.IIIF_QUEUE.sendBatch).toHaveBeenCalledExactlyOnceWith([
      { body: task }
    ])
    fetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
    await expect(sendTasks(localProcessingQueue, [task])).rejects.toThrow('503')
  } finally {
    fetch.mockRestore()
  }
})
