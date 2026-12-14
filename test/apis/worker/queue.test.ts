import { expect, it, vi } from 'vitest'
import { enqueueMapColors } from '@allmaps/api-shared/map-processes'
import {
  batchImportTasks,
  type ImportTask,
  type ProcessingTask
} from '@allmaps/api-shared/processing'
import worker, {
  InteractiveProcessing,
  BulkProcessing
} from '../../../workers/processing/src/worker.ts'
import { BulkProcessing as LocalBulkProcessing } from '../../../workers/processing/src/local.ts'

vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {
    protected readonly env: Env
    constructor(_context: unknown, env: Env) {
      this.env = env
    }
  }
}))
vi.mock('cloudflare:workflows', () => ({ NonRetryableError: Error }))

vi.mock('@allmaps/api-shared/map-processes', () => ({
  enqueueMapColors: vi.fn()
}))
vi.mock('@allmaps/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@allmaps/db')>()),
  getPgContext: () => ({ db: {}, close: async () => {} })
}))

it.each([
  ['processing-interactive', 'INTERACTIVE_WORKFLOW'],
  ['processing-interactive-dev', 'INTERACTIVE_WORKFLOW'],
  ['processing-bulk', 'BULK_WORKFLOW'],
  ['processing-bulk-dev', 'BULK_WORKFLOW']
])('routes %s to %s and retries failed starts', async (queue, binding) => {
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
    { queue, messages } as unknown as MessageBatch<ImportTask>,
    { [binding]: { createBatch } } as unknown as Env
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

it('shares analysis backfills across deliveries and retries exhausted instances once', async () => {
  const task = {
    type: 'map-analysis',
    imageId: '0123456789abcdef',
    mapId: 'legacy/map',
    checksum: '00abcdef01234567'
  } as const
  const backfill = { ...task, backfillMapVersion: 7 }
  const instances = new Map<string, string>()
  const createBatch = vi.fn(
    ({ instances: requests }: { instances: { id: string }[] }) => {
      const seen = new Set<string>()
      const errors = []
      for (const [index, { id }] of requests.entries()) {
        if (instances.has(id))
          errors.push({ index, code: seen.has(id) ? 10415 : 10405 })
        else instances.set(id, 'queued')
        seen.add(id)
      }
      return Promise.resolve({ errors })
    }
  )
  const env = {
    BULK_WORKFLOW: {
      createBatch,
      get: async (id: string) => ({
        status: async () => ({ status: instances.get(id) })
      })
    }
  } as unknown as Env
  const submit = async (...tasks: ProcessingTask[]) => {
    const messages = tasks.map((body, index) => ({
      body,
      id: `message-${createBatch.mock.calls.length}-${index}`,
      ack: vi.fn(),
      retry: vi.fn()
    }))
    await worker.queue(
      {
        queue: 'processing-bulk',
        messages
      } as unknown as MessageBatch<ProcessingTask>,
      env
    )
    for (const message of messages) {
      expect(message.ack).toHaveBeenCalledOnce()
      expect(message.retry).not.toHaveBeenCalled()
    }
  }

  await submit(backfill, backfill)
  const [id] = instances.keys()
  expect(id).toMatch(/^analysis-v[0-9]+-[a-f0-9]{32}$/)
  for (const status of ['queued', 'running', 'complete']) {
    instances.set(id, status)
    await submit(backfill)
    expect(instances.size).toBe(1)
  }

  instances.set(id, 'errored')
  await Promise.all([submit(backfill), submit(backfill)])
  expect([...instances.keys()]).toEqual([id, id + '-1'])
  instances.set(id + '-1', 'terminated')
  await submit(backfill)
  expect(instances.has(id + '-2')).toBe(true)

  await submit(
    { ...backfill, backfillMapVersion: 8 },
    { ...backfill, checksum: 'aaaaaaaaaaaaaaaa' },
    { ...backfill, mapId: 'other' },
    { ...backfill, imageId: 'bbbbbbbbbbbbbbbb' },
    task,
    task
  )
  expect(instances.size).toBe(9)
  expect([...instances.keys()].slice(-2)).toEqual([
    expect.stringMatching(/^message-/),
    expect.stringMatching(/^message-/)
  ])
})

it('retries only the backfill whose existing Workflow could not be checked', async () => {
  const messages = ['map1', 'map2'].map((mapId) => ({
    id: 'delivery-' + mapId,
    body: {
      type: 'map-analysis',
      imageId: '0123456789abcdef',
      checksum: '00abcdef01234567',
      mapId,
      backfillMapVersion: 0
    },
    ack: vi.fn(),
    retry: vi.fn()
  }))
  const env = {
    BULK_WORKFLOW: {
      createBatch: async () => ({ errors: [{ index: 0, code: 10405 }] }),
      get: async () => ({ status: async () => ({ status: 'unknown' }) })
    }
  } as unknown as Env
  await worker.queue(
    {
      queue: 'processing-bulk',
      messages
    } as unknown as MessageBatch<ProcessingTask>,
    env
  )
  expect(messages[0].retry).toHaveBeenCalledOnce()
  expect(messages[0].ack).not.toHaveBeenCalled()
  expect(messages[1].ack).toHaveBeenCalledOnce()
  expect(messages[1].retry).not.toHaveBeenCalled()
})

it('validates a local import batch before sending it to the queue', async () => {
  const local = (await import('../../../workers/processing/src/local.ts'))
    .default
  const sendBatch = vi.fn()
  const bulk = vi.fn()
  const env = {
    INTERACTIVE_QUEUE: { sendBatch },
    BULK_QUEUE: { sendBatch: bulk }
  } as unknown as Cloudflare.DevEnv
  const post = (body: unknown, lane = 'interactive') =>
    local.fetch(
      new Request('http://127.0.0.1/__dev/processing', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Allmaps-Processing': lane
        },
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
  expect((await post(messages, 'bulk')).status).toBe(204)
  expect(bulk).toHaveBeenCalledExactlyOnceWith(messages)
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
  const workflow = new LocalBulkProcessing({} as ExecutionContext, {} as Env)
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
    const workflow = new BulkProcessing(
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

it.each([
  [BulkProcessing, 'BULK_WORKFLOW'],
  [InteractiveProcessing, 'INTERACTIVE_WORKFLOW']
] as const)('shares manifest scans within %s', async (Workflow, binding) => {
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
    [binding]: { createBatch, get: async () => ({ status }) }
  } as unknown as Env
  const workflow = new Workflow({} as ExecutionContext, env)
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

it.each([
  [BulkProcessing, 'BULK_QUEUE'],
  [InteractiveProcessing, 'INTERACTIVE_QUEUE']
] as const)(
  'queues colors on the thumbnail queue for %s',
  async (Workflow, binding) => {
    const env = {
      THUMBNAILS_ENABLED: 'true',
      HYPERDRIVE: { connectionString: 'test' },
      BULK_QUEUE: { sendBatch: vi.fn() },
      INTERACTIVE_QUEUE: { sendBatch: vi.fn() }
    } as unknown as Env
    const workflow = new Workflow({} as ExecutionContext, env)
    const task = { type: 'thumbnail', imageId: '0123456789abcdef' } as const
    const step = {
      do: async (name: string, _options: unknown, run: () => Promise<void>) => {
        if (name === 'Queue prominent colors') await run()
      }
    }
    await workflow.run(
      { payload: task } as Parameters<typeof workflow.run>[0],
      step as unknown as Parameters<typeof workflow.run>[1]
    )
    expect(vi.mocked(enqueueMapColors).mock.lastCall?.[1]).toBe(env[binding])
  }
)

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
  const workflow = new LocalBulkProcessing({} as ExecutionContext, {} as Env)
  await workflow.run(
    { payload: task } as Parameters<typeof workflow.run>[0],
    step as unknown as Parameters<typeof workflow.run>[1]
  )
  expect(step.do.mock.calls.map(([name]) => name)).toEqual([
    'Inspect metadata, canvas offset 0',
    'Inspect metadata, canvas offset 128'
  ])
})
