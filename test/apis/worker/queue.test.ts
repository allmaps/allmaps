import { expect, it, vi } from 'vitest'
import {
  batchImportTasks,
  type ImportTask,
  type ProcessingTask
} from '@allmaps/api-shared/processing'
import worker, {
  IiifProcessing
} from '../../../workers/iiif-processing/src/worker.ts'
import { IiifProcessing as LocalIiifProcessing } from '../../../workers/iiif-processing/src/local.ts'

vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {
    protected readonly env: Env
    constructor(_context: unknown, env: Env) {
      this.env = env
    }
  }
}))
vi.mock('cloudflare:workflows', () => ({ NonRetryableError: Error }))

it('acknowledges running workflows on redelivery and retries failed starts', async () => {
  const messages = ['new', 'already-started', 'failed'].map((id) => ({
    id,
    body: {
      type: 'import',
      resourceType: 'image',
      url: `https://publisher.example/${id}/info.json`
    },
    ack: vi.fn(),
    retry: vi.fn()
  }))
  const createBatch = vi.fn(async () => ({
    errors: [
      { index: 2, code: 10000 },
      { index: 1, code: 10405 }
    ]
  }))
  await worker.queue(
    { messages } as unknown as MessageBatch<ImportTask>,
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

it('validates a local import batch before sending it to the queue', async () => {
  const local = (await import('../../../workers/iiif-processing/src/local.ts'))
    .default
  const sendBatch = vi.fn()
  const env = { IIIF_QUEUE: { sendBatch } } as unknown as Cloudflare.DevEnv
  const post = (body: unknown) =>
    local.fetch(
      new Request('http://127.0.0.1/__dev/iiif-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }),
      env
    )
  const messages = [
    {
      body: {
        type: 'import',
        resourceType: 'manifest',
        url: 'https://publisher.example/manifest'
      }
    }
  ]
  expect((await post([...messages, { body: {} }])).status).toBe(400)
  expect(sendBatch).not.toHaveBeenCalled()
  expect((await post(messages)).status).toBe(204)
  expect(sendBatch).toHaveBeenCalledExactlyOnceWith(messages)
})

it('preserves order when batching by message count or UTF-8 bytes', () => {
  const task = (path: string): ImportTask => ({
    type: 'import',
    resourceType: 'manifest',
    url: 'https://publisher.example/' + path
  })
  const small = Array.from({ length: 101 }, (_, index) => task(String(index)))
  const large = ['a', 'b', 'c'].map((id) => task(id + '界'.repeat(30_000)))
  for (const [tasks, lengths] of [
    [small, [100, 1]],
    [large, [2, 1]]
  ] as const) {
    const batches = batchImportTasks(tasks)
    expect(batches.map((batch) => batch.length)).toEqual(lengths)
    expect(batches.flat().map((message) => message.body)).toEqual(tasks)
  }
})

it('processes every saved metadata page without running import or thumbnail steps', async () => {
  const step = {
    do: vi
      .fn()
      .mockResolvedValueOnce({ checksum: 'saved', offset: 128 })
      .mockResolvedValueOnce(null)
  }
  const task = {
    type: 'metadata',
    kind: 'year',
    manifestId: '0123456789abcdef'
  } as const
  const workflow = new LocalIiifProcessing({} as ExecutionContext, {} as Env)
  await workflow.run(
    { payload: task } as Parameters<typeof workflow.run>[0],
    step as unknown as Parameters<typeof workflow.run>[1]
  )
  expect(step.do.mock.calls.map(([name]) => name)).toEqual([
    'Inspect metadata, canvas offset 0',
    'Inspect metadata, canvas offset 128'
  ])
})

it.each(['false', undefined])(
  'skips thumbnail jobs but still imports and inspects manifests with THUMBNAILS_ENABLED=%s',
  async (enabled) => {
    const workflow = new IiifProcessing(
      {} as ExecutionContext,
      {
        THUMBNAILS_ENABLED: enabled
      } as Env
    )
    const step = { do: vi.fn().mockResolvedValueOnce({ id: 'manifest' }) }
    const run = (payload: ProcessingTask) =>
      workflow.run(
        { payload } as Parameters<typeof workflow.run>[0],
        step as unknown as Parameters<typeof workflow.run>[1]
      )
    await run({ type: 'thumbnail', imageId: '0123456789abcdef' })
    await run({
      type: 'map-colors',
      imageId: '0123456789abcdef',
      maps: [{ mapId: 'map', inputChecksum: '0'.repeat(32) }]
    })
    expect(step.do).not.toHaveBeenCalled()
    await run({
      type: 'import',
      resourceType: 'manifest',
      url: 'https://publisher.example/manifest'
    })
    expect(step.do.mock.calls.map(([name]) => name)).toEqual([
      'Verify and save source',
      'Inspect metadata, canvas offset 0'
    ])
  }
)

it('continues both imports to thumbnails while their shared manifest scan is queued', async () => {
  const manifestId = '0123456789abcdef'
  const checksum = '00abcdef01234567'
  const scanId = 'scan-' + manifestId + '-' + checksum
  const instances = new Set<string>()
  const createBatch = vi.fn(async ({ instances: [request] }) => {
    if (instances.has(request.id))
      return { errors: [{ index: 0, code: 10405 }] }
    instances.add(request.id)
    return { errors: [] }
  })
  const status = vi.fn().mockResolvedValue({ status: 'queued' })
  const env = {
    THUMBNAILS_ENABLED: 'true',
    PROCESS: { createBatch, get: async () => ({ status }) }
  } as unknown as Env
  const workflow = new IiifProcessing({} as ExecutionContext, env)
  const step = {
    do: vi.fn(async (name: string, operation: () => Promise<unknown>) => {
      if (name === 'Verify and save source') return { id: manifestId }
      if (name === 'Inspect metadata, canvas offset 0')
        return { offset: 0, checksum, scanId }
      if (name === 'Queue thumbnails after start') return ''
      return operation()
    })
  }
  const task = {
    type: 'import',
    resourceType: 'manifest',
    url: 'https://publisher.example/manifest'
  } as const
  const run = () =>
    workflow.run(
      { payload: task } as Parameters<typeof workflow.run>[0],
      step as unknown as Parameters<typeof workflow.run>[1]
    )
  await Promise.all([run(), run()])
  expect([...instances]).toEqual([scanId])
  expect(createBatch).toHaveBeenCalledWith({
    instances: [
      { id: scanId, params: { type: 'scan-manifest', manifestId, checksum } }
    ]
  })
  expect(status).toHaveBeenCalledTimes(1)
  expect(
    step.do.mock.calls.filter(
      ([name]) => name === 'Queue thumbnails after start'
    )
  ).toHaveLength(2)
})

it('processes the pages of a shared scan without starting another workflow', async () => {
  const checksum = '00abcdef01234567'
  const task = {
    type: 'scan-manifest',
    manifestId: '0123456789abcdef',
    checksum
  } as const
  const step = {
    do: vi
      .fn()
      .mockResolvedValueOnce({ offset: 128, checksum })
      .mockResolvedValueOnce(null)
  }
  const workflow = new LocalIiifProcessing({} as ExecutionContext, {} as Env)
  await workflow.run(
    { payload: task } as Parameters<typeof workflow.run>[0],
    step as unknown as Parameters<typeof workflow.run>[1]
  )
  expect(step.do.mock.calls.map(([name]) => name)).toEqual([
    'Inspect metadata, canvas offset 0',
    'Inspect metadata, canvas offset 128'
  ])
})
