import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { existsSync } from 'node:fs'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestProject } from 'vitest/node'
import { initializePglite } from '../../../../tools/apis/src/migrations.ts'

export default async function setup(project: TestProject) {
  // CI restores this pristine snapshot only for identical migration inputs.
  const cached = process.env.ALLMAPS_API_SCHEMA_CACHE
  if (cached && existsSync(cached)) {
    project.provide('databaseTemplate', cached)
    return
  }
  const directory = await mkdtemp(
    join(
      process.env.ALLMAPS_API_TEST_TMPDIR ?? tmpdir(),
      'allmaps-api-template-'
    )
  )
  const template = join(directory, 'database.tar')
  const cleanup = () => rm(directory, { recursive: true, force: true })
  try {
    const client = await PGlite.create({ extensions: { postgis } })
    try {
      await initializePglite(client)
      const snapshot = await client.dumpDataDir('none')
      await writeFile(template, new Uint8Array(await snapshot.arrayBuffer()))
    } finally {
      await client.close()
    }
    if (cached) await copyFile(template, cached)
    project.provide('databaseTemplate', template)
    return cleanup
  } catch (error) {
    await cleanup()
    throw error
  }
}
