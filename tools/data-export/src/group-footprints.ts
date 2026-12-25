import { readFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'

import Flatbush from 'flatbush'

import {
  footprintBounds,
  getTileBand,
  outlineMaxZoom,
  outlineZoomRange
} from './tile-bands.ts'
import {
  intersectionOverUnion,
  minimumOverlap,
  projectFootprint,
  similarBoundaries,
  type Polygon
} from './footprint-similarity.ts'
import { sourceBands, readTileData } from './tile-data.ts'
import type { TileMetadata } from './tile-metadata.ts'

type Feature = {
  type: 'Feature'
  geometry: { type: 'Polygon'; coordinates: Polygon } | null
  properties: TileMetadata & {
    id: string
    mapId?: string
    resourceMask?: string
    organizationName?: string
    isPartner?: boolean
    resourceId?: string
    resourceWidth?: number
    resourceHeight?: number
    year?: number
    area?: number
    modified: number
  }
}

export function latestFootprints(features: Feature[]) {
  const latest = new Map<string, Feature>()
  for (const feature of features) {
    const { id, mapId, modified } = feature.properties
    const shortId = mapId ?? id.split('/').filter(Boolean).at(-1)
    if (!shortId) throw new Error(`Missing map ID for ${id}`)
    const previous = latest.get(shortId)
    if (!previous || modified > previous.properties.modified)
      latest.set(shortId, feature)
  }
  return [...latest].filter(
    ([, feature]) => feature.geometry?.coordinates[0]?.length
  )
}

function prepareFootprints(features: Feature[]) {
  return latestFootprints(features)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, feature]) => {
      const rings = feature.geometry!.coordinates
      const { width, height, ...bounds } = footprintBounds(rings[0])
      return {
        id,
        feature,
        bounds,
        band: getTileBand(feature.properties.area),
        zoomRange: outlineZoomRange(width, height),
        footprint: projectFootprint(rings),
        ranges: [] as ZoomRange[]
      }
    })
}

type ZoomRange = {
  minzoom: number
  maxzoom: number
  otherMapIds: string
  mapCount: number
}

export function* groupFootprints(features: Feature[]) {
  const maps = prepareFootprints(features)
  if (!maps.length) return
  const index = new Flatbush(maps.length)
  for (const { footprint } of maps)
    index.add(footprint.centerX, footprint.centerY)
  index.finish()

  const overlapCache = new Map<number, number>()
  const representatives = new Set<number>()
  function bestMatch(i: number, tolerance: number) {
    const sheet = maps[i].feature.properties
    const a = maps[i].footprint
    const neighbors = index.search(
      a.centerX - tolerance,
      a.centerY - tolerance,
      a.centerX + tolerance,
      a.centerY + tolerance
    )
    let best: number | undefined
    let bestOverlap = minimumOverlap
    for (const j of neighbors) {
      if (!representatives.has(j)) continue
      const candidate = maps[j].feature.properties
      if (
        sheet.imageMapCount !== candidate.imageMapCount ||
        sheet.manifestMapCount !== candidate.manifestMapCount ||
        sheet.year !== candidate.year ||
        sheet.organizationId !== candidate.organizationId ||
        sheet.hasAnalysisIssues !== candidate.hasAnalysisIssues
      )
        continue
      const b = maps[j].footprint
      if (!similarBoundaries(a, b, tolerance)) continue
      const key = Math.min(i, j) * maps.length + Math.max(i, j)
      let overlap = overlapCache.get(key)
      if (overlap === undefined) {
        overlap = intersectionOverUnion(a, b)
        overlapCache.set(key, overlap)
      }
      if (
        overlap > bestOverlap ||
        (overlap === bestOverlap && (best === undefined || j < best))
      ) {
        best = j
        bestOverlap = overlap
      }
    }
    return best
  }

  for (let zoom = 0; zoom <= outlineMaxZoom; zoom++) {
    // Projected coordinates use a 512-pixel world at zoom zero.
    const tolerance = 3 / 2 ** zoom
    for (const i of representatives) {
      if (zoom > maps[i].zoomRange.maxzoom) representatives.delete(i)
    }
    const hidden: number[] = []
    for (const [i, map] of maps.entries()) {
      if (
        zoom < map.zoomRange.minzoom ||
        zoom > map.zoomRange.maxzoom ||
        representatives.has(i)
      )
        continue
      if (bestMatch(i, tolerance) === undefined) representatives.add(i)
      else hidden.push(i)
    }

    // Later representatives may be a closer fit. Assign each member directly
    // to the best surviving outline so a chain of overlaps cannot merge a sheet.
    const members = new Map<number, string[]>()
    for (const i of hidden) {
      const representative = bestMatch(i, tolerance)
      if (representative === undefined)
        throw new Error(`No representative for ${maps[i].id}`)
      const ids = members.get(representative)
      if (ids) ids.push(maps[i].id)
      else members.set(representative, [maps[i].id])
    }
    for (const i of representatives) {
      const ids = members.get(i) ?? []
      const otherMapIds = ids.join(',')
      const ranges = maps[i].ranges
      const previous = ranges.at(-1)
      if (previous?.otherMapIds === otherMapIds) previous.maxzoom = zoom
      else
        ranges.push({
          minzoom: zoom,
          maxzoom: zoom,
          otherMapIds,
          mapCount: 1 + ids.length
        })
    }
  }

  for (const { feature, bounds, band, ranges } of maps) {
    for (const { minzoom, maxzoom, mapCount, otherMapIds } of ranges) {
      yield {
        ...feature,
        tippecanoe: { layer: band.layer, minzoom, maxzoom },
        properties: {
          ...feature.properties,
          ...bounds,
          tileBand: band.id,
          mapCount,
          ...(otherMapIds && { otherMapIds })
        }
      }
    }
  }
}

if (process.argv[1] === import.meta.filename) {
  const collection = JSON.parse(await readFile(process.argv[2], 'utf8'))
  const data = await readTileData(process.argv[3])
  for (const { properties } of collection.features) {
    if (!properties.isPartner) delete properties.organizationId
    Object.assign(properties, sourceBands(data.get(properties.id)?.counts))
  }
  function* lines() {
    for (const feature of groupFootprints(collection.features))
      yield JSON.stringify(feature) + '\n'
  }
  await pipeline(lines(), process.stdout)
}
