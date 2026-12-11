import { readFile } from 'node:fs/promises'
import { and, eq, isNull } from 'drizzle-orm'
import { expect, it, vi } from 'vitest'

import { schema } from '@allmaps/db'
import { generateChecksum, generateId } from '../../../packages/id/src/index.ts'
import { deriveMetadata } from '../../../workers/iiif-processing/src/derive-metadata.ts'
import { importResource } from '../../../workers/iiif-processing/src/import-resource.ts'
import { createTestContext } from '../test/helpers/context.ts'

it('derives and refreshes manifest and canvas years from the verified source', async ({
  onTestFinished
}) => {
  const { db, close } = await createTestContext()
  onTestFinished(close)
  const manifest = JSON.parse(
    await readFile(
      new URL(
        '../../../packages/iiif-parser/test/input/manifest.3.sfo-1762679999.json',
        import.meta.url
      ),
      'utf8'
    )
  )
  manifest.id = 'https://maps.example/atlas'
  manifest.label = { en: ['Atlas of 1875'] }
  manifest.navDate = false
  delete manifest.summary
  const [dated, undated] = manifest.items
  dated.label = { en: ['Map of 1860'] }
  undated.label = { en: ['Index'] }
  const datedId = await generateId(dated.id)
  const fetchSource = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json(manifest))
  onTestFinished(() => fetchSource.mockRestore())
  const task = {
    type: 'import',
    resourceType: 'manifest',
    url: manifest.id
  } as const
  const { id } = await importResource(db, task)
  const table = schema.derivedMetadata
  const rows = () => db.select().from(table).where(eq(table.manifestId, id))
  const planScan = () =>
    deriveMetadata(db, 'manifest', id, null, { limit: 1, shareLargeScan: true })
  const [scan, overlap] = await Promise.all([planScan(), planScan()])
  expect(scan).toMatchObject({
    offset: 0,
    scanId: expect.stringMatching(/^scan-/)
  })
  expect(overlap).toEqual(scan)
  expect(await rows()).toEqual([])
  const firstPage = await deriveMetadata(db, 'manifest', id, null, { limit: 1 })
  expect(firstPage?.offset).toBe(1)
  const partial = await rows()
  expect(partial).toHaveLength(1)
  expect(partial[0]).toMatchObject({ canvasId: datedId, value: 1860 })
  expect(await deriveMetadata(db, 'manifest', id, null, { limit: 1 })).toEqual(
    firstPage
  )
  expect(await rows()).toEqual(partial)
  expect(
    await deriveMetadata(db, 'manifest', id, firstPage, { limit: 1 })
  ).toBeNull()
  const records = await rows()
  expect(records).toHaveLength(2)
  expect(records).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        canvasId: null,
        value: 1875,
        kind: 'year',
        sourceChecksum: firstPage?.checksum,
        processorVersion: 3,
        canvasProcessorVersion: 3,
        details: expect.objectContaining({ source: 'label', year: 1875 })
      }),
      expect.objectContaining({ canvasId: datedId, value: 1860 })
    ])
  )

  // A complete manifest skips even the first page of an unchanged atlas.
  expect(
    await deriveMetadata(db, 'manifest', id, null, { limit: 1 })
  ).toBeNull()
  expect(await rows()).toEqual(expect.arrayContaining(records))

  // Pre-migration manifest rows can belong to a partially processed atlas.
  await db
    .update(table)
    .set({ canvasProcessorVersion: null })
    .where(and(eq(table.manifestId, id), isNull(table.canvasId)))
  expect(await deriveMetadata(db, 'manifest', id, null, { limit: 1 })).toEqual(
    firstPage
  )
  await deriveMetadata(db, 'manifest', id, firstPage, { limit: 1 })
  expect(await rows()).toContainEqual(
    expect.objectContaining({
      canvasId: null,
      canvasProcessorVersion: 3
    })
  )

  // Empty canvas rows written by the old worker are left for manual cleanup.
  const legacy = {
    manifestId: id,
    canvasId: await generateId(undated.id),
    kind: 'year',
    value: null,
    processorVersion: 1,
    sourceChecksum: 'legacy'
  }
  await db.insert(table).values(legacy)

  // A second manifest can describe the same canvas differently.
  manifest.id = task.url + '/other'
  dated.label = { en: ['Map of 1790'] }
  const other = await importResource(db, { ...task, url: manifest.id })
  await deriveMetadata(db, 'manifest', other.id, null)
  expect(
    await db.select().from(table).where(eq(table.canvasId, datedId))
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ manifestId: id, value: 1860 }),
      expect.objectContaining({ manifestId: other.id, value: 1790 })
    ])
  )

  manifest.id = task.url
  manifest.label = { en: ['Revised atlas'] }
  dated.label = { en: ['Map'] }
  await importResource(db, {
    ...task,
    checksum: await generateChecksum(manifest)
  })
  expect(await deriveMetadata(db, 'manifest', id, firstPage)).toBeNull()
  expect(await rows()).toHaveLength(3)
  expect(await rows()).toContainEqual(
    expect.objectContaining({ canvasId: null, value: 1875 })
  )
  await deriveMetadata(db, 'manifest', id, null)
  expect(await rows()).toHaveLength(2)
  expect(await rows()).toContainEqual(expect.objectContaining(legacy))
  expect(await rows()).toContainEqual(
    expect.objectContaining({
      canvasId: null,
      value: null,
      canvasProcessorVersion: 3
    })
  )
  expect(
    await deriveMetadata(db, 'manifest', id, null, { limit: 1 })
  ).toBeNull()
  expect(
    await db.select().from(table).where(eq(table.manifestId, other.id))
  ).toContainEqual(expect.objectContaining({ canvasId: datedId, value: 1790 }))
  expect(fetchSource).toHaveBeenCalledTimes(3)
})
