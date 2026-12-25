import { readFile, writeFile } from 'node:fs/promises'

import { readTileMaps } from './read-tile-maps.ts'
import { encodeResourceMask } from './resource-mask.ts'
import { footprintBounds } from './tile-bands.ts'
import { maskShapeZoom } from './heat-points.ts'

type Part = { id?: string; type: string; label?: unknown; partOf?: Part[] }
export function mapTitle(parts: Part[]) {
  const canvases = parts.filter((part) => part.type === 'Canvas')
  const manifests = [
    ...parts,
    ...canvases.flatMap((part) => part.partOf ?? [])
  ].filter((part) => part.type === 'Manifest')
  for (const item of [...canvases, ...manifests]) {
    for (const label of Object.values(item.label ?? {}).flat()) {
      if (typeof label !== 'string') continue
      const title = label.trim().replace(/\s+/gu, ' ')
      if (
        !/\p{L}/u.test(title) ||
        /^(?:(?:page|p\.?|map|sheet|image|scan|canvas|blad|pagina|fig(?:ure)?|kaart|folio|planche|vue)[\s\p{P}\d]*|recto|verso|image - image|NP|N\/A|Untitled|Generated from .* named query|Alle UvA kaarten zonder metadata)$/iu.test(
          title
        )
      )
        continue
      return title
    }
  }
}

type TileData = {
  width: number
  height: number
  shapeZoom?: number
  title?: string
  resourceMask?: string
  counts: Counts
}

export async function readTileData(path: string) {
  return new Map<string, TileData>(JSON.parse(await readFile(path, 'utf8')))
}

type Counts = { imageMapCount: number; manifestMapCount: number }

function collectManifests(parts: Part[], ids: Set<string>) {
  for (const part of parts) {
    if (part.type === 'Manifest' && part.id) ids.add(part.id)
    if (part.partOf) collectManifests(part.partOf, ids)
  }
}

// Count distinct georeferenced maps across the export, including maps outside
// the current view. An image may occur on several canvases of the same atlas.
export async function prepareTileData(path: string) {
  const data = new Map<string, TileData>()
  const sources = new Map<string, { image: string; manifests: Set<string> }>()
  const images = new Map<string, number>()
  const totals = new Map<string, number>()
  for await (const map of readTileMaps(path)) {
    const id = map._allmaps?.id ?? map.id
    if (!id || !map.geoMask?.coordinates[0]?.length) continue
    const image = map._allmaps?.image?.id ?? map.resource.id
    const manifests = new Set<string>()
    collectManifests(map.resource.partOf ?? [], manifests)
    const { width, height } = footprintBounds(map.geoMask.coordinates[0])
    data.set(id, {
      width,
      height,
      shapeZoom: maskShapeZoom(Math.max(width, height)),
      title: mapTitle(map.resource.partOf ?? []),
      resourceMask: encodeResourceMask(map),
      counts: { imageMapCount: 0, manifestMapCount: 0 }
    })
    sources.set(id, { image, manifests })
    images.set(image, (images.get(image) ?? 0) + 1)
    for (const manifest of manifests)
      totals.set(manifest, (totals.get(manifest) ?? 0) + 1)
  }
  for (const [id, { image, manifests }] of sources) {
    let manifestMapCount = 0
    for (const manifest of manifests)
      manifestMapCount = Math.max(manifestMapCount, totals.get(manifest)!)
    data.get(id)!.counts = {
      imageMapCount: images.get(image)!,
      manifestMapCount
    }
  }
  return data
}

// Only the lower bounds of the selectable ranges matter for aggregation.
export function sourceBands(counts?: Counts) {
  if (!counts) return {}
  return {
    imageMapCount: Math.min(counts.imageMapCount, 2),
    manifestMapCount: [100, 50, 10, 2, 1, 0].find(
      (minimum) => counts.manifestMapCount >= minimum
    )
  }
}

if (process.argv[1] === import.meta.filename) {
  const data = await prepareTileData(process.argv[2])
  await writeFile(process.argv[3], JSON.stringify([...data]))
}
