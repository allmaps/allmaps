import type { ProcessingQueues } from '@allmaps/api-shared/processing'
import { schema } from '@allmaps/db'
import { inject } from 'vitest'
import { openAsBlob } from 'node:fs'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  createPgliteContext,
  apiEnvironment,
  type PgliteContext
} from '@allmaps/tools-apis'
import { assertTemporaryPath, testDirectory } from './isolation.ts'
import { createTestEnvironment } from './environment.ts'
import { fixtureMap } from '../fixtures/map.ts'

declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- Vitest extends this interface through declaration merging.
  export interface ProvidedContext {
    databaseTemplate: string
  }
}

export async function temporaryDirectory(prefix: string) {
  return mkdtemp(join(testDirectory(), prefix))
}

export async function createTestContext(
  options: {
    dataDir?: string
    seed?: 'map' | 'demo'
    processingQueues?: ProcessingQueues
    thumbnailsEnabled?: boolean
  } = {},
  template?: Blob
) {
  testDirectory()
  if (options.dataDir) {
    assertTemporaryPath(options.dataDir)
    if (template && (await readdir(options.dataDir)).length)
      throw new Error('Can only restore a fixture into a fresh test directory')
  }
  const context = await createPgliteContext({
    dataDir: options.dataDir,
    loadDataDir:
      template ??
      (options.dataDir
        ? undefined
        : await openAsBlob(inject('databaseTemplate'))),
    processingQueues: options.processingQueues,
    environment: apiEnvironment(
      createTestEnvironment({
        THUMBNAILS_ENABLED: String(options.thumbnailsEnabled ?? false)
      }),
      'pglite',
      options.dataDir ?? 'api-test'
    ),
    seed: options.seed === 'demo' ? 'demo' : undefined
  })
  try {
    if (options.seed === 'map') {
      const { id: uri, width, height } = fixtureMap.resource
      await context.db.insert(schema.images).values({
        id: createHash('sha1').update(uri).digest('hex').slice(0, 16),
        uri,
        width,
        height,
        embedded: false,
        data: {
          id: uri,
          type: 'ImageService3',
          profile: 'level2',
          protocol: 'http://iiif.io/api/image',
          width,
          height
        }
      })
      await context.shareDb.saveMaps([fixtureMap])
      await context.shareDb.flushPendingSnapshots()
      if (context.shareDb.persistErrors)
        throw new Error('Failed to persist the test map')
    }
    return context
  } catch (error) {
    await context.close()
    throw error
  }
}

// Start persistence tests from a migrated schema, then reopen the real files.
export async function createPersistentTestContext(
  prefix: string,
  seed: 'map' | 'demo'
) {
  const dataDir = await temporaryDirectory(prefix)
  const template = await openAsBlob(inject('databaseTemplate'))
  const context = await createTestContext({ dataDir, seed }, template)
  return { dataDir, context }
}

// Capture the untouched demo seed once in each test file that resets it per case.
let demoTemplate: Blob | undefined
export async function createDemoTestContext() {
  const context = await createTestContext({ seed: 'demo' }, demoTemplate)
  try {
    demoTemplate ??= await context.client.dumpDataDir('none')
    return context
  } catch (error) {
    await context.close()
    throw error
  }
}

export type TestContext = PgliteContext
