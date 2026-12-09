import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { beforeAll, expect, it } from 'vitest'
import type { RunnerConfiguration } from '@allmaps/tools-apis'
import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { nodeConfiguration, startTestRunner } from './helpers/runner.ts'

let configuration: RunnerConfiguration
let initializing: ReturnType<typeof startTestRunner>

// Both startup checks need a closed, freshly seeded database. A real SIGTERM
// during initialization prepares that state once, before either test runs.
beforeAll(async () => {
  configuration = await nodeConfiguration()
  initializing = startTestRunner({ ...configuration, seedOnly: true })
  try {
    expect(await initializing.initializing).toBe(true)
  } finally {
    await initializing.stop()
  }
}, 60000)

it('finishes initialization when SIGTERM arrives before opening listeners', async () => {
  expect(await initializing.ready).toBe(false)
  expect(await initializing.exited, initializing.output).toBe(0)
  const client = await PGlite.create({
    dataDir: configuration.dataDir,
    extensions: { postgis }
  })
  try {
    expect(
      (
        await client.query(
          'SELECT count(*)::int AS count FROM maps WHERE latest'
        )
      ).rows
    ).toEqual([{ count: 3 }])
  } finally {
    await client.close()
  }
}, 60000)

it('refuses to serve or apply pending migrations on an existing database', async () => {
  const migration = join(
    configuration.migrationsDirectory!,
    '20990101000000_native_test'
  )
  await mkdir(migration)
  await writeFile(join(migration, 'snapshot.json'), '{}')
  await writeFile(
    join(migration, 'migration.sql'),
    'CREATE TABLE native_test (id int);'
  )
  const rejected = startTestRunner(configuration)
  try {
    expect(await rejected.ready).toBe(false)
    expect(await rejected.exited).not.toBe(0)
    expect(rejected.output).toContain('missing local migrations')
    await expect(
      fetch(configuration.environment.PUBLIC_REST_BASE_URL + '/maps')
    ).rejects.toThrow()
  } finally {
    await rejected.stop()
  }
  const client = await PGlite.create({
    dataDir: configuration.dataDir,
    extensions: { postgis }
  })
  try {
    expect(
      (await client.query("SELECT to_regclass('native_test') AS name")).rows
    ).toEqual([{ name: null }])
  } finally {
    await client.close()
  }
}, 60000)
