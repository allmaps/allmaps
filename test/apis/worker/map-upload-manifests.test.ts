import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { schema } from '@allmaps/db'
import { generateId } from '../../../packages/id/src/sync.ts'
import { uploadedMapManifestTasks } from '@allmaps/api-shared/db'
import type { ImportTask, ProcessingTask } from '@allmaps/api-shared/processing'
import { deriveMetadata } from '../../../workers/iiif-processing/src/derive-metadata.ts'
import { importResource } from '../../../workers/iiif-processing/src/import-resource.ts'
import { IiifProcessing } from '../../../workers/iiif-processing/src/worker.ts'
import { fixtureMap } from '../test/fixtures/map.ts'
import { createTestContext, type TestContext } from '../test/helpers/context.ts'

vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {
    protected readonly env: Env
    constructor(_context: unknown, env: Env) {
      this.env = env
    }
  }
}))
vi.mock('cloudflare:workflows', () => ({ NonRetryableError: Error }))
vi.mock('@allmaps/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@allmaps/db')>()),
  getPgContext: () => ({ db: context.db, close: async () => {} })
}))

let context: TestContext
let cookie: string
const messages: ProcessingTask[] = []
beforeAll(async () => {
  context = await createTestContext({
    seed: 'demo',
    processingQueue: {
      async sendBatch(batch) {
        messages.push(...batch.map(({ body }) => body))
      }
    }
  })
  const login = await context.rest.handle(
    new Request(context.env.PUBLIC_REST_BASE_URL + '/__dev/login/local-admin', {
      method: 'POST'
    })
  )
  expect(login.status).toBe(200)
  cookie = login.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
})
afterAll(async () => context?.close())

it.for(['maps first', 'manifest first', 'overlapping'] as const)(
  'saves two sheets and processes one publisher manifest: %s',
  async (order, { onTestFinished }) => {
    messages.length = 0
    const { db, rest, shareDb, env } = context
    const manifest = JSON.parse(
      await readFile(
        new URL(
          '../../../packages/iiif-parser/test/input/manifest.3.sfo-1762679999.json',
          import.meta.url
        ),
        'utf8'
      )
    )
    const uri = 'https://publisher.example/' + order.replaceAll(' ', '-')
    manifest.id = uri
    manifest.label = { en: ['Atlas of 1875'] }
    delete manifest.navDate
    delete manifest.summary
    const maps = [0, 1].map((index) => {
      const canvas = manifest.items[index]
      canvas.id = uri + '/sheet/' + index
      canvas.label = { en: ['Sheet ' + index] }
      const imageUri = uri + '/image/' + index
      const body = canvas.items[0].items[0].body
      body.service = [
        { id: imageUri, type: 'ImageService3', profile: 'level2' }
      ]
      return {
        ...fixtureMap,
        resource: {
          ...fixtureMap.resource,
          id: imageUri,
          partOf: [
            {
              type: 'Canvas',
              id: canvas.id,
              partOf: [{ type: 'Manifest', id: uri }]
            }
          ]
        }
      }
    })
    let publisherFetches = 0
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (url, options) => {
        if (url === uri) {
          publisherFetches++
          return Response.json(manifest)
        }
        if (url === env.PUBLIC_LIVE_BASE_URL + '/maps') {
          const saved = await shareDb.saveMaps(
            JSON.parse(String(options?.body))
          )
          await shareDb.flushPendingSnapshots()
          return Response.json(saved)
        }
        const image = maps.find((m) => url === m.resource.id + '/info.json')
        if (image)
          return Response.json({
            ...image.resource,
            protocol: 'http://iiif.io/api/image',
            profile: 'level2'
          })
        throw new Error('Unexpected request: ' + url)
      })
    onTestFinished(() => fetcher.mockRestore())
    const submit = async (path: string, body: unknown) => {
      const response = await rest.handle(
        new Request(env.PUBLIC_REST_BASE_URL + path, {
          method: 'POST',
          headers: { Cookie: cookie, 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        })
      )
      expect(response.status).toBe(202)
      expect(await response.text()).toBe('')
      if (path === '/maps') {
        const task = messages.findLast((task) => task.type === 'replace-maps')
        expect(task?.maps).toEqual(maps)
        const workflow = new IiifProcessing(
          {} as ExecutionContext,
          {
            ...env,
            HYPERDRIVE: { connectionString: 'test' },
            IIIF_QUEUE: {
              sendBatch: async (batch: { body: ProcessingTask }[]) => {
                messages.push(...batch.map((message) => message.body))
              }
            }
          } as unknown as Env
        )
        const step = {
          do: (_name: string, ...args: unknown[]) =>
            (args.at(-1) as () => Promise<unknown>)()
        }
        await workflow.run(
          { payload: task } as Parameters<typeof workflow.run>[0],
          step as unknown as Parameters<typeof workflow.run>[1]
        )
      }
    }
    const imports = () =>
      messages.filter(
        (t): t is ImportTask =>
          t.type === 'import' && t.resourceType === 'manifest'
      )
    const process = async (task: ImportTask) => {
      const source = await importResource(db, task)
      await deriveMetadata(db, 'manifest', source.id, null)
    }
    if (order === 'manifest first') {
      await submit('/manifests', { url: uri })
      await process(imports()[0])
      await submit('/maps', maps)
      expect(imports()).toHaveLength(1)
    } else {
      await submit('/maps', maps)
      expect(imports()).toHaveLength(1)
      if (order === 'maps first') await process(imports()[0])
      await submit('/manifests', { url: uri })
      expect(imports()).toHaveLength(order === 'maps first' ? 1 : 2)
      await Promise.all(
        imports()
          .slice(order === 'maps first' ? 1 : 0)
          .map(process)
      )
    }
    expect(publisherFetches).toBe(1)
    expect(await uploadedMapManifestTasks(db, maps)).toEqual([])
    for (const map of maps) {
      const res = await rest.handle(
        new Request(
          env.PUBLIC_REST_BASE_URL +
            '/images/' +
            generateId(map.resource.id) +
            '/maps'
        )
      )
      expect(await res.json()).toMatchObject([{ _allmaps: { year: 1875 } }])
    }
    // An old processor needs only saved JSON, even for an annotation without partOf.
    const table = schema.derivedMetadata
    await db
      .update(table)
      .set({ processorVersion: 0 })
      .where(eq(table.manifestId, generateId(uri)))
    expect(
      await uploadedMapManifestTasks(
        db,
        maps.map((m) => ({
          ...m,
          resource: { ...m.resource, partOf: undefined }
        }))
      )
    ).toEqual([{ type: 'metadata', kind: 'year', manifestId: generateId(uri) }])
    // A later upload refreshes expired publisher data even if its year was processed.
    await db
      .update(schema.manifests)
      .set({ updatedAt: new Date(0) })
      .where(eq(schema.manifests.id, generateId(uri)))
    const [refresh] = await uploadedMapManifestTasks(db, maps)
    expect(refresh.type).toBe('import')
    await process(refresh as ImportTask)
    expect(publisherFetches).toBe(2)
  }
)
