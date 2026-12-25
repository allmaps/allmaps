import { readFile } from 'node:fs/promises'
import { toDbMap3 } from '@allmaps/api-shared'
import type { DbMap1 } from '@allmaps/db'
import { eq, sql } from 'drizzle-orm'
import { expect, it, vi } from 'vitest'
import { schema } from '@allmaps/db'
import type { ApiMap, MapAnalysis } from '@allmaps/api-shared/types'
import type { ProcessingQueue } from '@allmaps/api-shared/processing'
import {
  countPendingMapAnalysis,
  enqueueMapAnalysis,
  processMapAnalysis
} from '@allmaps/api-shared/map-analysis'
import { analyzeMap } from '../../../workers/processing/src/map-analysis.ts'
import {
  createAnalysisPublisher,
  createThumbnailPublisher
} from '../../../apis/live/src/map-processing-publisher.ts'
import AllmapsShareDB from '../../../apis/live/src/sharedb/sharedb.ts'
import { createTestContext } from '../test/helpers/context.ts'
import { fixtureMap } from '../test/fixtures/map.ts'

it('saves later edits while analysis and thumbnail publication are pending', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext({ seed: 'map' })
  onTestFinished(close)
  const [original] = await db.select().from(schema.maps)
  const release = Promise.withResolvers<void>()
  const analysis = vi.fn(() => release.promise)
  const thumbnail = vi.fn(() => release.promise)
  const live = new AllmapsShareDB({ db }, thumbnail, undefined, analysis)
  let closing: Promise<void> | undefined
  try {
    const edited = structuredClone(fixtureMap)
    edited.resourceMask[0] = [10, 10]
    await live.updateMap(original.id, edited)
    const entry = live.persistEntries.get(original.imageId)!
    void entry.debouncedPersist.flush()
    await vi.waitFor(() => {
      expect(analysis).toHaveBeenCalledOnce()
      expect(thumbnail).toHaveBeenCalledOnce()
    })

    edited.resourceMask[0] = [20, 20]
    await live.updateMap(original.id, edited)
    const closed = vi.fn()
    closing = live.close().then(closed)
    await vi.waitFor(() => {
      expect(analysis).toHaveBeenCalledTimes(2)
      expect(thumbnail).toHaveBeenCalledTimes(2)
    })
    const latest = await db.query.maps.findFirst({
      where: { id: original.id, latest: true }
    })
    expect(latest?.map).toMatchObject({ resourceMask: edited.resourceMask })
    expect(closed).not.toHaveBeenCalled()
  } finally {
    release.resolve()
    await (closing ?? live.close())
  }
})

it('routes analysis and thumbnails with the last saved change on the sheet', async ({
  onTestFinished
}) => {
  const bulk = {
    sendBatch: vi
      .fn<ProcessingQueue['sendBatch']>()
      .mockResolvedValue(undefined)
  }
  const interactive = {
    sendBatch: vi
      .fn<ProcessingQueue['sendBatch']>()
      .mockResolvedValue(undefined)
  }
  const { db, env, rest, close } = await createTestContext({
    seed: 'map',
    processingQueues: { bulk, interactive }
  })
  onTestFinished(close)
  const transport = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation((input, init) => rest.handle(new Request(input, init)))
  onTestFinished(() => transport.mockRestore())
  const live = new AllmapsShareDB(
    { db },
    createThumbnailPublisher({ ...env, THUMBNAILS_ENABLED: true }),
    undefined,
    createAnalysisPublisher(env)
  )
  onTestFinished(() => live.close())
  const map = structuredClone(fixtureMap)
  map.gcps[0].geo = [4.88, 52.37]
  await live.saveMaps([map])
  await live.flushPendingSnapshots()
  const types = (queue: typeof bulk) =>
    queue.sendBatch.mock.calls
      .flatMap(([batch]) => batch.map(({ body }) => body.type))
      .sort()
  expect(types(bulk)).toEqual(['map-analysis', 'thumbnail'])
  expect(types(interactive)).toEqual([])

  // A PATCH arriving during the import debounce supersedes the pending snapshot.
  bulk.sendBatch.mockClear()
  map.gcps[0].geo = [4.87, 52.37]
  const [saved] = await live.saveMaps([map])
  map.gcps[0].geo = [4.86, 52.37]
  await live.updateMap(saved.mapIds[0], map)
  await live.flushPendingSnapshots()
  expect(types(interactive)).toEqual(['map-analysis', 'thumbnail'])
  expect(types(bulk)).toEqual([])
})

it('analyzes only the current eligible revision and publishes a compact summary', async ({
  onTestFinished
}) => {
  const sendBatch = vi
    .fn<ProcessingQueue['sendBatch']>()
    .mockResolvedValue(undefined)
  const queue = { sendBatch }
  const { db, rest, annotations, env, close } = await createTestContext({
    seed: 'map',
    processingQueues: { interactive: queue, bulk: { sendBatch: vi.fn() } }
  })
  onTestFinished(close)
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation((input, init) => rest.handle(new Request(input, init)))
  onTestFinished(() => fetch.mockRestore())
  const live = new AllmapsShareDB(
    { db },
    undefined,
    undefined,
    createAnalysisPublisher(env)
  )
  onTestFinished(() => live.close())
  const [original] = await db.select().from(schema.maps)
  const edit = async (map: typeof fixtureMap) => {
    sendBatch.mockClear()
    await live.updateMap(original.id, map)
    await live.flushPendingSnapshots()
  }
  const summary = async () => {
    const response = await rest.handle(
      new Request(env.PUBLIC_REST_BASE_URL + '/maps/' + original.id)
    )
    expect(response.status).toBe(200)
    return ((await response.json()) as ApiMap)._allmaps?.analysis
  }
  const queued = () => {
    const [message] = sendBatch.mock.calls[0][0]
    if (message.body.type !== 'map-analysis')
      throw new Error('Expected map analysis')
    return { task: message.body, delay: message.delaySeconds! }
  }
  const unauthorized = await rest.handle(
    new Request(
      env.PUBLIC_REST_BASE_URL + '/internal/map-analysis/' + original.imageId,
      { method: 'POST' }
    )
  )
  expect(unauthorized.status).toBe(401)
  await db.update(schema.maps).set({ updatedAt: sql`now() - interval '1 day'` })
  expect(await countPendingMapAnalysis(db)).toBe(1)
  expect(await enqueueMapAnalysis(db, queue, { limit: 1 })).toBe(1)
  const old = queued()
  expect(old.delay).toBe(0)
  expect(old.task.backfillMapVersion).toBe(original.version)
  const edited = structuredClone(fixtureMap)
  edited.gcps[0].geo = [4.9, 52.369]
  await edit(edited)
  const intermediate = queued()
  expect(intermediate.task).not.toHaveProperty('backfillMapVersion')
  edited.gcps[0].geo = [4.904, 52.369]
  await edit(edited)
  const current = queued()
  expect(current.delay).toBeGreaterThan(55)
  expect(current.delay).toBeLessThanOrEqual(60)
  const analyze = vi.fn(analyzeMap)
  await processMapAnalysis(db, old.task, analyze)
  await processMapAnalysis(db, intermediate.task, analyze)
  expect(analyze).not.toHaveBeenCalled()
  expect(await summary()).toBeUndefined()
  await processMapAnalysis(db, current.task, analyze)
  await processMapAnalysis(db, current.task, analyze)
  expect(analyze).toHaveBeenCalledTimes(1)
  const [row] = await db
    .select()
    .from(schema.mapDerivedMetadata)
    .where(eq(schema.mapDerivedMetadata.kind, 'analysis'))
  const stored = row.value as MapAnalysis
  expect(stored.summary).toEqual({
    warnings: expect.arrayContaining(['polynomial1sheartoohigh']),
    errors: []
  })
  expect(stored.shearDegrees?.x).toEqual(expect.any(Number))
  expect(stored.meanDistortion?.angularDegrees).toEqual(expect.any(Number))
  expect(stored.findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ message: expect.any(String) })
    ])
  )
  expect(await summary()).toEqual(stored.summary)
  const annotation = await annotations.handle(
    new Request(env.PUBLIC_ANNOTATIONS_BASE_URL + '/maps/' + original.id)
  )
  expect(await annotation.json()).toHaveProperty(
    'body._allmaps.analysis',
    stored.summary
  )
  expect(await countPendingMapAnalysis(db)).toBe(0)
  edited.gcps[0].geo = [4.903, 52.369]
  await edit(edited)
  expect(await summary()).toBeUndefined()
  edited.gcps = edited.gcps.slice(0, 2)
  await edit(edited)
  expect(sendBatch).not.toHaveBeenCalled()
  expect(await countPendingMapAnalysis(db)).toBe(0)
})

it('returns empty code arrays for a map with only informational findings', async () => {
  const map = structuredClone(fixtureMap)
  map.gcps[2].geo = [4.9, 52.3639]
  map.gcps[3].geo = [4.89, 52.3639]
  const { summary, findings } = analyzeMap(await toDbMap3(map))
  expect(findings.some(({ type }) => type === 'info')).toBe(true)
  expect(summary).toEqual({ warnings: [], errors: [] })
})

it('summarizes repeated warnings and errors once while retaining each finding', async () => {
  const map = structuredClone(fixtureMap)
  map.resourceMask = [
    [100, 100],
    [900, 100],
    [900, 900],
    [100, 900]
  ]
  map.gcps.push(
    { resource: [50, 25], geo: map.gcps[0].geo },
    { resource: [975, 25], geo: map.gcps[1].geo }
  )
  const stored = await toDbMap3(map)
  // JSONB key order can differ from the order shown in Editor.
  stored.gcps = Object.fromEntries(Object.entries(stored.gcps).reverse())
  const { summary, findings } = analyzeMap(stored)
  const outside = findings.filter((f) => f.code === 'gcpoutsidemask')
  expect(outside).toHaveLength(6)
  expect(outside[0]).toMatchObject({
    gcpIndex: 0,
    resourcePoint: map.gcps[0].resource,
    message: expect.stringContaining('GCP 1 ')
  })
  expect(findings.filter((f) => f.code === 'gcpgeorepeatedpoint')).toHaveLength(
    2
  )
  expect(
    summary.warnings.filter((code) => code === 'gcpoutsidemask')
  ).toHaveLength(1)
  expect(summary.errors).toEqual(['gcpgeorepeatedpoint'])
})

it('retains signed shear and local distortion values with their locations', async () => {
  const path = new URL(
    '../../../packages/analyze/test/input/georeferenced-map-triangulationfoldsover.json',
    import.meta.url
  )
  const map = await toDbMap3(JSON.parse(await readFile(path, 'utf8')))
  const { summary, findings, shearDegrees, meanDistortion } = analyzeMap(map)
  expect(shearDegrees!.x).toBeLessThan(-5.7)
  expect(summary.warnings).toContain('polynomial1sheartoohigh')
  expect(meanDistortion?.angularDegrees).toEqual(expect.any(Number))
  expect(findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: 'twoomegadistortiontoohigh',
        geoPoint: expect.any(Array),
        resourcePoint: expect.any(Array),
        distortion: { angularDegrees: expect.any(Number) }
      })
    ])
  )
})

it('counts only complete control points on a legacy active map', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext({ seed: 'map' })
  onTestFinished(close)
  const [row] = await db.select().from(schema.maps)
  const { width, height, type, id } = fixtureMap.resource
  const gcps: DbMap1['gcps'] = {}
  for (const [index, point] of fixtureMap.gcps.slice(0, 3).entries())
    gcps[String(index)] = {
      id: String(index),
      image: point.resource,
      world: point.geo
    }
  const map: DbMap1 = {
    version: 1,
    id: row.id,
    image: { id: row.imageId, uri: id, width: width!, height: height!, type },
    pixelMask: fixtureMap.resourceMask,
    gcps
  }
  await db.update(schema.maps).set({ map })
  expect(await countPendingMapAnalysis(db)).toBe(1)
  delete gcps['2'].world
  await db.update(schema.maps).set({ map })
  expect(await countPendingMapAnalysis(db)).toBe(0)
})
