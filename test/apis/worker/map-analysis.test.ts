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
import { analyzeMap } from '../../../workers/iiif-processing/src/map-analysis.ts'
import { createAnalysisPublisher } from '../../../apis/live/src/map-processing-publisher.ts'
import AllmapsShareDB from '../../../apis/live/src/sharedb/sharedb.ts'
import { createTestContext } from '../test/helpers/context.ts'
import { fixtureMap } from '../test/fixtures/map.ts'

it('analyzes only the current eligible revision and publishes a compact summary', async ({
  onTestFinished
}) => {
  const sendBatch = vi
    .fn<ProcessingQueue['sendBatch']>()
    .mockResolvedValue(undefined)
  const queue = { sendBatch }
  const { db, rest, annotations, env, close } = await createTestContext({
    seed: 'map',
    processingQueue: queue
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
  const edited = structuredClone(fixtureMap)
  edited.gcps[0].geo = [4.9, 52.369]
  await edit(edited)
  const intermediate = queued()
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
  expect(stored.summary.possibleIssue).toBe(true)
  expect(stored.summary.shearDegrees?.x).toEqual(expect.any(Number))
  expect(stored.meanDistortion?.angularDegrees).toEqual(expect.any(Number))
  expect(stored.findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ message: expect.any(String) })
    ])
  )
  expect(
    stored.summary.findings.every((f) => Object.keys(f).length === 2)
  ).toBe(true)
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

it('retains signed shear and local distortion values with their locations', async () => {
  const path = new URL(
    '../../../packages/analyze/test/input/georeferenced-map-triangulationfoldsover.json',
    import.meta.url
  )
  const map = await toDbMap3(JSON.parse(await readFile(path, 'utf8')))
  const { summary, findings, meanDistortion } = analyzeMap(map)
  expect(summary.shearDegrees!.x).toBeLessThan(-5.7)
  expect(summary.possibleIssue).toBe(true)
  expect(summary.findings).toContainEqual({
    type: 'warning',
    code: 'polynomial1sheartoohigh'
  })
  expect(new Set(summary.findings.map((f) => f.type + '/' + f.code)).size).toBe(
    summary.findings.length
  )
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
