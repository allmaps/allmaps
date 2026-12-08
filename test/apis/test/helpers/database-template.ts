import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestProject } from 'vitest/node'
import { initializePglite } from '../../../../tools/apis/src/migrations.ts'

export default async function setup(project: TestProject) {
  const directory = await mkdtemp(join(tmpdir(), 'allmaps-api-template-'))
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
    project.provide('databaseTemplate', template)
    return cleanup
  } catch (error) {
    await cleanup()
    throw error
  }
}
