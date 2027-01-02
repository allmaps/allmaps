import { randomUUID } from 'node:crypto'
import {
  appendFile,
  mkdir,
  readFile,
  rename,
  rm,
  truncate,
  writeFile
} from 'node:fs/promises'
import path from 'node:path'

import { z } from 'zod'

const resultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('accepted') }),
  z.object({ status: z.literal('success'), id: z.string(), uri: z.string() }),
  z.object({ status: z.literal('failed'), error: z.string() })
])

const headerSchema = z.object({
  version: z.literal(2),
  collectionUrl: z.string(),
  apiUrl: z.string()
})
const legacySchema = headerSchema.extend({
  version: z.literal(1),
  results: z.record(z.string(), resultSchema)
})
const entrySchema = z.object({ url: z.string(), result: resultSchema })

export type ImportResult = z.infer<typeof resultSchema>

function line(url: string, result: ImportResult) {
  return JSON.stringify({ url, result }) + '\n'
}

export async function readState(
  filename: string,
  collectionUrl: string,
  apiUrl: string
) {
  const completed = new Set<string>()
  let initial = JSON.stringify({ version: 2, collectionUrl, apiUrl }) + '\n'
  let repairOffset: number | undefined
  let contents: string | undefined
  try {
    contents = await readFile(filename, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }

  if (contents !== undefined) {
    const lines = contents.split('\n')
    const first = lines[0].trim() === '{' ? undefined : JSON.parse(lines[0])
    const state =
      first?.version === 2
        ? headerSchema.parse(first)
        : legacySchema.parse(JSON.parse(contents))
    if (state.collectionUrl !== collectionUrl || state.apiUrl !== apiUrl)
      throw new Error(
        'Checkpoint belongs to a different collection or API target'
      )

    if (state.version === 1) {
      for (const [url, result] of Object.entries(state.results)) {
        initial += line(url, result)
        if (result.status !== 'failed') completed.add(url)
      }
    } else {
      initial = ''
      // A newline commits a record. Discard a torn final write before appending.
      if (lines.at(-1)) {
        if (lines.length === 1) throw new Error('Incomplete checkpoint header')
        repairOffset = Buffer.byteLength(
          contents.slice(0, contents.lastIndexOf('\n') + 1)
        )
      }
      for (let index = 1; index < lines.length - 1; index++) {
        const { url, result } = entrySchema.parse(JSON.parse(lines[index]))
        if (result.status === 'failed') completed.delete(url)
        else completed.add(url)
      }
    }
  }

  async function append(urls: string[], result: ImportResult) {
    if (initial) {
      // Install a new header or convert a legacy checkpoint once, atomically.
      await mkdir(path.dirname(filename), { recursive: true })
      const temporary = filename + '.' + randomUUID() + '.tmp'
      try {
        await writeFile(temporary, initial)
        await rename(temporary, filename)
      } finally {
        await rm(temporary, { force: true })
      }
      initial = ''
    }
    if (repairOffset !== undefined) {
      await truncate(filename, repairOffset)
      repairOffset = undefined
    }
    await appendFile(filename, urls.map((url) => line(url, result)).join(''))
  }
  return { completed, append }
}
