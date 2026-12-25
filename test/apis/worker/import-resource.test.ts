import { toDbMap3 } from '@allmaps/api-shared'
import { fixtureMap } from '../test/fixtures/map.ts'
import {
  importTaskSchema,
  type ProcessingTask
} from '@allmaps/api-shared/processing'
import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { generateIiifChecksum } from '@allmaps/iiif-parser'
import { eq } from 'drizzle-orm'
import { schema } from '@allmaps/db'
import { generateChecksum, generateId } from '../../../packages/id/src/index.ts'
import { importResource } from '../../../workers/processing/src/import-resource.ts'
import { createTestContext, type TestContext } from '../test/helpers/context.ts'

let context: TestContext
beforeAll(async () => {
  context = await createTestContext()
})
afterAll(async () => {
  await context?.close()
})

it('stores canonical metadata even when the Editor saw a different proxy payload', async ({
  onTestFinished
}) => {
  const { db } = context
  const uri = 'https://canonical.example/proxy-test'
  const url = 'https://proxy.example/iiif/info.json'
  const canonical = {
    id: uri,
    type: 'ImageService3',
    profile: 'level2',
    protocol: 'http://iiif.io/api/image',
    width: 900,
    height: 900
  }
  const proxy = { ...canonical, width: 800 }
  const fetchFn = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (request) => {
      if (request === url) return Response.json(proxy)
      if (request === uri + '/info.json') return Response.json(canonical)
      throw new Error('Unexpected image request')
    })
  onTestFinished(() => fetchFn.mockRestore())
  const id = await generateId(uri)
  const task = {
    type: 'import',
    resourceType: 'image',
    url,
    expectedId: id
  } as const
  await expect(
    importResource(db, {
      ...task,
      expectedId: undefined,
      checksum: await generateChecksum(canonical)
    })
  ).rejects.toThrow('Checksum mismatch')
  expect(fetchFn).toHaveBeenCalledTimes(1)
  await expect(
    importResource(db, { ...task, expectedId: '0000000000000000' })
  ).rejects.toThrow('Canonical resource ID mismatch')
  expect(await db.query.images.findFirst({ where: { id } })).toBeUndefined()
  for (const width of [800, 700]) {
    proxy.width = width
    await importResource(db, {
      ...task,
      checksum: await generateIiifChecksum('image', proxy)
    })
    expect(await db.query.images.findFirst({ where: { id } })).toMatchObject({
      data: canonical,
      checksum: await generateIiifChecksum('image', canonical)
    })
  }
})

it.for(['image', 'manifest'] as const)(
  'checks the publisher domain before following a scoped %s redirect',
  async (resourceType, { onTestFinished }) => {
    const url = 'https://publisher.example/source'
    const fetchFn = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.redirect('https://other.example/source'))
    onTestFinished(() => fetchFn.mockRestore())
    await expect(
      importResource(context.db, {
        type: 'import',
        resourceType,
        url,
        domains: ['publisher.example']
      })
    ).rejects.toMatchObject({ status: 403 })
    expect(fetchFn).toHaveBeenCalledExactlyOnceWith(
      url,
      expect.objectContaining({ redirect: 'manual' })
    )
  }
)

it('rebuilds unchanged manifest links after the publisher approves a service domain', async ({
  onTestFinished
}) => {
  const { db } = context
  const data = JSON.parse(
    await readFile(
      new URL(
        '../../../packages/iiif-parser/test/input/manifest.3.sfo-1762679999.json',
        import.meta.url
      ),
      'utf8'
    )
  )
  const url = 'https://registration.example/manifest'
  const preferred = 'https://registration.example/iiif/3/map'
  const alternate = 'https://scans.registration.example/iiif/2/map'
  data.id = url
  data.items = data.items.slice(0, 1)
  data.items[0].id = url + '/canvas'
  data.items[0].items[0].items[0].body.service = [
    { id: preferred, type: 'ImageService3', profile: 'level2' },
    { id: alternate, type: 'ImageService2', profile: 'level2' }
  ]
  const fetchFn = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json(data))
  onTestFinished(() => fetchFn.mockRestore())
  const organizationId = 'registration-test'
  await db.insert(schema.organizations).values({
    id: organizationId,
    name: organizationId,
    slug: organizationId,
    homepage: 'https://registration.example',
    createdAt: new Date()
  })
  const task = {
    type: 'import',
    resourceType: 'manifest',
    url
  } as const
  await expect(
    importResource(db, { ...task, domains: ['registration.example'] })
  ).rejects.toMatchObject({ status: 403 })
  const { id } = await importResource(db, task)
  const links = schema.manifestsToCanvases
  const services = () =>
    db
      .select({ services: links.imageServiceUris })
      .from(links)
      .where(eq(links.manifestId, id))
  expect(await services()).toEqual([{ services: [] }])
  await db.insert(schema.organizationUrls).values({
    organizationId,
    url: 'scans.registration.example',
    type: 'domain'
  })
  await importResource(db, {
    ...task,
    domains: ['registration.example', 'scans.registration.example']
  })
  expect(await services()).toEqual([{ services: [preferred, alternate] }])
})

it('skips matching Editor sources regardless of age and imports publisher changes', async ({
  onTestFinished
}) => {
  const sendBatch = vi.fn(async (_messages: { body: ProcessingTask }[]) => {})
  const context = await createTestContext({
    processingQueues: {
      interactive: { sendBatch },
      bulk: { sendBatch: vi.fn() }
    }
  })
  onTestFinished(() => context.close())
  const uri = 'https://publisher.example/queued-image'
  const id = await generateId(uri)
  const data = {
    id: uri,
    type: 'ImageService3',
    profile: 'level2',
    protocol: 'http://iiif.io/api/image',
    width: 800,
    height: 600
  }
  const url = uri + '/info.json'
  const checksum = await generateIiifChecksum('image', data)
  const fetchSource = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json(data))
  onTestFinished(() => fetchSource.mockRestore())
  const submit = (body: { url: string; checksum?: string }) =>
    context.rest.handle(
      new Request(
        context.env.PUBLIC_REST_BASE_URL + '/internal/iiif/imports/' + id,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + context.env.LIVE_IMPORT_SECRET
          },
          body: JSON.stringify({
            uri,
            imageUri: uri,
            type: 'image',
            checksum: body.checksum
          })
        }
      )
    )
  expect((await submit({ url })).status).toBe(422)
  sendBatch.mockRejectedValueOnce(new Error('queue unavailable'))
  expect((await submit({ url, checksum })).status).toBe(503)
  expect((await submit({ url, checksum })).status).toBe(202)
  expect(fetchSource).not.toHaveBeenCalled()
  const [message] = sendBatch.mock.calls[1][0]
  const task = importTaskSchema.parse(message.body)
  expect(task).toEqual({
    type: 'import',
    resourceType: 'image',
    expectedId: id,
    url,
    checksum
  })
  await importResource(context.db, task)
  await importResource(context.db, task)
  expect(fetchSource).toHaveBeenCalledTimes(1)
  expect((await submit({ url, checksum })).status).toBe(204)
  expect(sendBatch).toHaveBeenCalledTimes(2)
  await context.db
    .update(schema.images)
    .set({ updatedAt: new Date(0) })
    .where(eq(schema.images.id, id))
  expect((await submit({ url, checksum })).status).toBe(204)
  await importResource(context.db, task)
  expect(fetchSource).toHaveBeenCalledTimes(1)
  expect((await submit({ url, checksum })).status).toBe(204)
  data.width = 1200
  expect(
    (
      await submit({
        url,
        checksum: await generateIiifChecksum('image', data)
      })
    ).status
  ).toBe(202)
  data.width = 1300 // Publisher changed again after Editor submitted.
  await importResource(
    context.db,
    importTaskSchema.parse(sendBatch.mock.calls.at(-1)![0][0].body)
  )
  expect(
    await context.db.query.images.findFirst({ where: { id } })
  ).toMatchObject({ width: 1300 })
})

it('ignores generated range IDs and detects changes to alt services and dates', async () => {
  const data = JSON.parse(
    await readFile(
      new URL(
        '../../../packages/iiif-parser/test/input/manifest.3.sfo-1762679999.json',
        import.meta.url
      ),
      'utf8'
    )
  )
  const checksum = () => generateIiifChecksum('manifest', data)
  data.structures = [{ id: 'https://library.example/range/1', type: 'Range' }]
  const original = await checksum()
  data.structures[0].id = 'https://library.example/range/2'
  expect(await checksum()).toBe(original)
  data.navDate = '1905-01-01T00:00:00Z'
  const dated = await checksum()
  expect(dated).not.toBe(original)
  data.navDate = '1906-01-01T00:00:00Z'
  const corrected = await checksum()
  expect(corrected).not.toBe(dated)
  data.items[0].items[0].items[0].body.service = [
    ...[data.items[0].items[0].items[0].body.service].flat(),
    {
      id: 'https://library.example/iiif/alternate',
      type: 'ImageService2',
      profile: 'level2'
    }
  ]
  expect(await checksum()).not.toBe(corrected)
})

it('only queues Editor sources after a saved user operation and skips further edits in that session', async () => {
  const sendBatch = vi.fn(async (_messages: { body: ProcessingTask }[]) => {})
  const context = await createTestContext({
    processingQueues: {
      interactive: { sendBatch },
      bulk: { sendBatch: vi.fn() }
    }
  })
  try {
    const map = await toDbMap3(fixtureMap)
    const doc = context.shareDb.connection.get('images', map.resource.id)
    doc.submitSource = true
    type Done = (error?: unknown) => void
    const saved = (submit: (done: Done) => void) =>
      new Promise<void>((resolve, reject) =>
        submit((error) => (error ? reject(error) : resolve()))
      )
    await saved((done) => doc.subscribe(done))
    await saved((done) => doc.create({}, 'json1', done))
    expect(sendBatch).not.toHaveBeenCalled()
    const source = {
      image: { uri: fixtureMap.resource.id, checksum: '1234567890abcdef' },
      manifest: {
        uri: 'https://publisher.example/atlas',
        checksum: 'abcdef1234567890'
      }
    }
    await saved((done) => doc.submitOp([map.id, { i: map }], { source }, done))
    await vi.waitFor(() => expect(sendBatch).toHaveBeenCalledTimes(2))
    expect(sendBatch.mock.calls.map(([batch]) => batch[0].body)).toMatchObject([
      { resourceType: 'image', expectedId: map.resource.id },
      { resourceType: 'manifest', editedImage: { uri: fixtureMap.resource.id } }
    ])
    await saved((done) => doc.submitOp([map.id, { r: map }], { source }, done))
    await context.shareDb.flushPendingSnapshots()
    expect(sendBatch).toHaveBeenCalledTimes(2)
  } finally {
    await context.close()
  }
})
