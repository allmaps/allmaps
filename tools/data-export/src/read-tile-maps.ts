import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'

import type { ApiMap } from '@allmaps/api-shared/types'

export async function* readTileMaps(path: string) {
  const lines = createInterface({
    input: createReadStream(path),
    crlfDelay: Infinity
  })
  // The export is newest first. Match the outline builder when more than
  // one revision of a map is marked latest.
  const seen = new Set<string>()
  for await (const line of lines) {
    const map: ApiMap = JSON.parse(line)
    const id = map._allmaps?.id ?? map.id
    if (!id || seen.has(id)) continue
    seen.add(id)
    yield map
  }
}
