import { readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { gzipSync } from 'node:zlib'
import { GeoJSONWrapper, fromVectorTileJs } from '@maplibre/vt-pbf'
import { tileIdToZxy, zxyToTileId } from 'pmtiles'
import { latestFootprints } from './group-footprints.ts'
import { mercatorY } from './heat-points.ts'
import { indexExtent, indexOutline } from './index-outline.ts'
import { sourceBands, readTileData } from './tile-data.ts'
import { footprintBounds } from './tile-bands.ts'

export function catalogCell(ring: number[][]) {
  const { width, height, west, east, south, north } = footprintBounds(ring)
  // Store each map once, at the zoom where its longer side is 128–256px.
  const z = Math.max(
    0,
    Math.min(14, 7 - Math.floor(Math.log2(Math.max(width, height))))
  )
  const size = 2 ** z
  const x = Math.floor((((west + east) / 2 + 180) / 360) * size) % size
  const y = Math.max(
    0,
    Math.min(
      size - 1,
      Math.floor(((mercatorY(south) + mercatorY(north)) / 2) * size)
    )
  )
  return {
    cell: zxyToTileId(z, x, y)
  }
}

type Tags = Record<string, number | string | boolean | undefined>
type Facet = {
  organizationId?: string
  year?: number
  hasAnalysisIssues: boolean
  imageMapCount?: number
  manifestMapCount?: number
  n: number
}
function count(facets: Map<string, Facet>, facet: Omit<Facet, 'n'>) {
  const key = JSON.stringify(facet)
  const previous = facets.get(key)
  if (previous) previous.n++
  else facets.set(key, { ...facet, n: 1 })
}

export async function appendCatalog(
  input: string,
  dataPath: string,
  path: string
) {
  const data = await readTileData(dataPath)
  const collection = JSON.parse(await readFile(input, 'utf8'))
  const items = latestFootprints(collection.features).map(
    ([mapId, feature]) => {
      const ring = feature.geometry!.coordinates[0]
      return {
        mapId,
        ring,
        properties: feature.properties,
        ...catalogCell(ring)
      }
    }
  )
  items.sort(
    (a, b) =>
      a.cell - b.cell ||
      (a.properties.year ?? Infinity) - (b.properties.year ?? Infinity) ||
      a.mapId.localeCompare(b.mapId)
  )
  const db = new DatabaseSync(path)
  db.exec('BEGIN')
  const put = db.prepare('INSERT INTO tiles VALUES (?,?,?,?)')
  type RecordRow = { tags: Tags; line?: [number, number][] }
  function tile(z: number, key: number, name: string, rows: RecordRow[]) {
    const [, x, y] = tileIdToZxy(zxyToTileId(z, 0, 0) + key)
    const features = rows.map(({ tags: properties, line }) => {
      const tags = Object.fromEntries(
        Object.entries(properties).filter(([, value]) => value != null)
      )
      return line
        ? { type: 2 as const, geometry: [line], tags }
        : {
            type: 1 as const,
            geometry: [[2048, 2048] as [number, number]],
            tags
          }
    })
    const layer = new GeoJSONWrapper(features, {
      version: 2,
      extent: rows[0].line ? indexExtent : 4096
    })
    layer.name = name
    const bytes = fromVectorTileJs({ layers: { [name]: layer } })
    put.run(z, x, 2 ** z - 1 - y, gzipSync(bytes))
  }
  const totals = new Map<string, Facet>()
  let page = 0
  let overflow = 400000002
  // Bound the size of each index tile. Additional parts are adjacent Hilbert
  // keys, so a client can batch them once it has read the first part.
  const partSize = 512
  for (let i = 0; i < items.length;) {
    const cell = items[i].cell
    const rows: RecordRow[] = []
    while (i < items.length && items[i].cell === cell) {
      const details: RecordRow[] = []
      while (
        i < items.length &&
        items[i].cell === cell &&
        details.length < 24
      ) {
        const { properties: p, ring } = items[i++]
        const {
          id,
          year,
          area,
          hasThumbnail,
          hasAnalysisIssues,
          prominentColor,
          resourceId,
          resourceWidth,
          resourceHeight
        } = p
        // Only partners participate in filtering and aggregate counts.
        const organizationId = p.isPartner ? p.organizationId : undefined
        const metadata = data.get(id)
        const counts = metadata?.counts
        count(totals, {
          ...sourceBands(counts),
          organizationId,
          year,
          hasAnalysisIssues: hasAnalysisIssues === true
        })
        const { line, fallback } = indexOutline(cell, ring)
        rows.push({
          line,
          tags: {
            page,
            id,
            ...counts,
            year,
            organizationId,
            hasAnalysisIssues,
            hasThumbnail,
            prominentColor,
            fallback
          }
        })
        const outline = JSON.stringify(
          ring.map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)])
        )
        details.push({
          tags: {
            id,
            ...counts,
            year,
            area,
            organizationId: p.organizationId,
            organizationName: p.organizationName,
            hasThumbnail,
            hasAnalysisIssues,
            prominentColor,
            resourceId,
            resourceWidth,
            resourceHeight,
            outline,
            title: metadata?.title,
            resourceMask: metadata?.resourceMask
          }
        })
      }
      tile(16, page++, 'details', details)
    }
    if (rows.length > partSize) {
      rows[0].tags.start = overflow
      rows[0].tags.parts = Math.ceil(rows.length / partSize) - 1
    }
    for (let j = 0; j < rows.length; j += partSize) {
      tile(
        15,
        j === 0 ? cell : overflow++,
        'catalog_v2',
        rows.slice(j, j + partSize)
      )
    }
  }
  tile(
    15,
    400000001,
    'totals',
    [...totals.values()].map((tags) => ({ tags }))
  )
  db.exec('COMMIT')
  db.close()
  console.log('Catalog:', items.length, 'maps in', page, 'pages')
}

if (process.argv[1] === import.meta.filename) {
  const [input, dataPath, path] = process.argv.slice(2)
  await appendCatalog(input, dataPath, path)
}
