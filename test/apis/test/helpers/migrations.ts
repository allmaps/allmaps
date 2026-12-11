import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { afterEach, beforeEach, onTestFinished } from 'vitest'
import { drizzle } from 'drizzle-orm/pglite'
import { migrateDatabase } from '@allmaps/db/migrations'
import {
  initializePglite,
  checkMigrations,
  pgliteMigrations
} from '../../../../tools/apis/src/migrations.ts'
import { testDirectory } from './isolation.ts'

export let directory: string
beforeEach(async () => {
  directory = await mkdtemp(join(testDirectory(), 'migrations-'))
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})
export async function migration(name: string, sql: string) {
  const path = join(directory, name)
  await mkdir(path, { recursive: true })
  await writeFile(join(path, 'snapshot.json'), '{}')
  await writeFile(join(path, 'migration.sql'), sql)
}
export const first = '20260101000000_first'
export const second = '20260102000000_second'
// These cases test migration history on an empty SQL database. Each copy starts
// before PostGIS or any application migration has run.
let emptyDatabase: Blob | undefined
export async function createDatabase(loadDataDir = emptyDatabase) {
  const client = await PGlite.create({ extensions: { postgis }, loadDataDir })
  onTestFinished(() => client.close())
  if (!loadDataDir) emptyDatabase = await client.dumpDataDir('none')
  return {
    client,
    initialize: () => initializePglite(client, directory),
    check: () => checkMigrations(pgliteMigrations(client), directory),
    migrateCi: () => migrateDatabase(drizzle({ client }), directory)
  }
}

// Most history checks start after the same first migration. Keep a pristine
// snapshot and give each case its own writable database and migration files.
let exampleDatabase: Blob | undefined
export async function createExampleDatabase() {
  await migration(first, 'CREATE TABLE example (value int);')
  const database = await createDatabase(exampleDatabase)
  if (!exampleDatabase) {
    await database.initialize()
    exampleDatabase = await database.client.dumpDataDir('none')
  }
  return database
}
