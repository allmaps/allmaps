import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { expect, it, vi } from 'vitest'
import {
  checkMigrations,
  initializePglite,
  migratePgliteDirectory,
  pgliteMigrations,
  postgresMigrations
} from '../../../tools/apis/src/migrations.ts'
import {
  directory,
  migration,
  first,
  second,
  createDatabase
} from './helpers/migrations.ts'

it('migrates an existing temporary directory, closes it, and never creates a missing database', async () => {
  const dataDir = join(directory, 'database')
  await expect(migratePgliteDirectory(dataDir, directory)).rejects.toThrow(
    'No existing PGlite'
  )
  await expect(stat(dataDir)).rejects.toMatchObject({ code: 'ENOENT' })
  await migration(
    first,
    'CREATE TABLE example (value int); INSERT INTO example VALUES (42);'
  )
  const original = await PGlite.create({ dataDir, extensions: { postgis } })
  try {
    await initializePglite(original, directory)
  } finally {
    await original.close()
  }
  await migration(second, 'ALTER TABLE example ADD COLUMN note text;')
  expect(await migratePgliteDirectory(dataDir, directory)).toEqual([second])
  const reopened = await PGlite.create({ dataDir, extensions: { postgis } })
  try {
    expect((await reopened.query('SELECT * FROM example')).rows).toEqual([
      { value: 42, note: null }
    ])
    await checkMigrations(pgliteMigrations(reopened), directory)
  } finally {
    await reopened.close()
  }
})

it('only sends read queries through the PostgreSQL adapter, for empty and migrated databases', async () => {
  const { client, initialize } = await createDatabase()
  await migration(first, 'CREATE TABLE example (value int);')
  const unsafe = vi.fn(async (sql: string, values?: unknown[]) => {
    expect(sql).toMatch(/^SELECT /)
    return (await client.query(sql, values)).rows
  })
  // Exercise the actual PostgreSQL reader using temporary PGlite as its only backend.
  const connection = postgresMigrations({ unsafe } as unknown as Parameters<
    typeof postgresMigrations
  >[0])
  await expect(checkMigrations(connection, directory)).rejects.toThrow(
    'missing local migrations'
  )
  await initialize()
  await checkMigrations(connection, directory)
  await migration(second, 'DROP TABLE example;')
  await expect(checkMigrations(connection, directory)).rejects.toThrow(
    'missing local migrations'
  )
  expect(
    (await client.query("SELECT to_regclass('example') AS name")).rows
  ).toEqual([{ name: 'example' }])
})
