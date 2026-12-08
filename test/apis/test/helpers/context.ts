import type { ProcessingQueue } from '@allmaps/api-shared/processing'
import { schema } from '@allmaps/db'
import { inject } from 'vitest'
import { openAsBlob } from 'node:fs'
import { createHash } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import {
  createPgliteContext,
  apiEnvironment,
  type PgliteContext,
  type RunnerConfiguration
} from '@allmaps/tools-apis'
import { startRunner } from './runner.ts'
import {
  assertTemporaryPath,
  testDirectory,
  allowTestPort,
  assertRunnerConfiguration
} from './isolation.ts'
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
    processingQueue?: ProcessingQueue
  } = {}
) {
  testDirectory()
  if (options.dataDir) assertTemporaryPath(options.dataDir)
  const context = await createPgliteContext({
    dataDir: options.dataDir,
    loadDataDir: options.dataDir
      ? undefined
      : await openAsBlob(inject('databaseTemplate')),
    processingQueue: options.processingQueue,
    environment: apiEnvironment(
      createTestEnvironment(),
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

export type TestContext = PgliteContext

export function startTestRunner(configuration: RunnerConfiguration) {
  const ports = [
    ...['REST', 'ANNOTATIONS', 'LIVE'].map((name) =>
      Number(
        new URL(configuration.environment[`PUBLIC_${name}_BASE_URL`]!).port
      )
    ),
    configuration.fixturePort!
  ]
  if (configuration.socketPort !== undefined)
    ports.push(configuration.socketPort)
  for (const port of ports) allowTestPort(port)
  assertRunnerConfiguration(configuration)
  return startRunner(configuration, ports)
}
