import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { z } from 'zod'

const resultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('queued') }),
  z.object({ status: z.literal('success'), id: z.string(), uri: z.string() }),
  z.object({ status: z.literal('failed'), error: z.string() })
])

const stateSchema = z.object({
  version: z.literal(1),
  collectionUrl: z.string(),
  apiUrl: z.string(),
  organizationId: z.string().optional(),
  results: z.record(z.string(), resultSchema)
})

export type ImportState = z.infer<typeof stateSchema>
export type ImportResult = z.infer<typeof resultSchema>

export async function readState(
  filename: string,
  collectionUrl: string,
  apiUrl: string,
  organizationId?: string
): Promise<ImportState> {
  let contents: string
  try {
    contents = await readFile(filename, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return { version: 1, collectionUrl, apiUrl, organizationId, results: {} }
  }

  const state = stateSchema.parse(JSON.parse(contents))
  if (
    state.collectionUrl !== collectionUrl ||
    state.apiUrl !== apiUrl ||
    state.organizationId !== organizationId
  ) {
    throw new Error(
      'Checkpoint belongs to a different source, API, or organization'
    )
  }
  return state
}

export async function writeState(filename: string, state: ImportState) {
  await mkdir(path.dirname(filename), { recursive: true })
  const temporary = `${filename}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`)
    await rename(temporary, filename)
  } finally {
    await rm(temporary, { force: true })
  }
}
