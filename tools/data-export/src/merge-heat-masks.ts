import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { gzipSync, gunzipSync } from 'node:zlib'
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile'
import { fromVectorTileJs } from '@maplibre/vt-pbf'
import { PbfReader } from 'pbf'

import { readTileData } from './tile-data.ts'
import { copyTileMetadata } from './tile-metadata.ts'
import { fitHeatPointTile } from './heat-point-tile.ts'

function decode(bytes: Uint8Array | null) {
  return bytes ? new VectorTile(new PbfReader(gunzipSync(bytes))).layers : {}
}

// Apply the byte budget locally. A crowded tile must not force sparse
// tiles at the same zoom to use rectangles for large isolated sheets.
const maskBudget = 395_000

function span(feature: Pick<VectorTileFeature, 'properties'>) {
  return Math.max(
    Number(feature.properties.width),
    Number(feature.properties.height)
  )
}

// Prefer large, isolated footprints. An axis-aligned rectangle is much
// more conspicuous there than among overlapping sheets in the same 64px cell.
function prioritizeMissing(missing: VectorTileFeature[]) {
  const limit = 64
  if (missing.length <= limit) return missing
  const counts = new Map<number, number>()
  const ranked = missing.map((feature) => {
    const [left, top, right, bottom] = feature.bbox()
    const column = Math.floor(((left + right) * 4) / feature.extent)
    const row = Math.floor(((top + bottom) * 4) / feature.extent)
    const cell = row * 16 + column
    counts.set(cell, (counts.get(cell) ?? 0) + 1)
    return { feature, cell, size: span(feature) }
  })
  ranked.sort(
    (a, b) => b.size / counts.get(b.cell)! - a.size / counts.get(a.cell)!
  )
  return ranked.slice(0, limit).map(({ feature }) => feature)
}

export function mergeTile(
  index: Uint8Array | null,
  detail: Uint8Array | null,
  zoom: number,
  dimensions: ReadonlyMap<
    string,
    { width: number; height: number; shapeZoom?: number }
  >,
  covered?: Set<string>
) {
  const layers = decode(index)
  const fallback = layers.small_map_masks
  const represented = new Set<string>()
  const members = new Map<string, string>()
  const masks: VectorTileFeature[] = []
  for (const layer of Object.values(decode(detail))) {
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i)
      const { id, otherMapIds, year, mapCount } = feature.properties
      const sheet = dimensions.get(String(id))
      if (sheet?.shapeZoom === undefined) continue
      represented.add(String(id).split('/').at(-1)!)
      if (typeof otherMapIds === 'string')
        for (const member of otherMapIds.split(',')) represented.add(member)
      if (
        zoom < sheet.shapeZoom - 1 ||
        Math.max(sheet.width, sheet.height) * 2 ** zoom > 160
      )
        continue
      feature.properties = {
        id,
        width: Number(sheet.width.toPrecision(2)),
        height: Number(sheet.height.toPrecision(2)),
        shapeZoom: sheet.shapeZoom,
        ...(typeof mapCount === 'number' &&
          mapCount > 1 && { weight: mapCount }),
        ...copyTileMetadata(feature.properties),
        ...(year !== undefined && { year })
      }
      if (covered && typeof otherMapIds === 'string')
        members.set(String(id), otherMapIds)
      masks.push(feature)
    }
  }
  // Keep the detailed groups. Use remaining space for the largest missing
  // sheets, bounding triangulation work even on dense overview tiles.
  const missing: VectorTileFeature[] = []
  for (let i = 0; fallback && i < fallback.length; i++) {
    const feature = fallback.feature(i)
    if (represented.has(String(feature.properties.id).split('/').at(-1)!))
      continue
    if (span(feature) * 2 ** zoom > 160) continue
    missing.push(feature)
  }
  const retained = prioritizeMissing(missing)
  if (
    !masks.length &&
    retained.length === (fallback?.length ?? 0) &&
    (!index || index.length <= maskBudget)
  ) {
    if (covered)
      for (const feature of retained) covered.add(String(feature.properties.id))
    return index
  }
  masks.push(...retained)
  delete layers.small_map_masks
  // Preserve the detailed tile's integer coordinates, including holes and clipped edges.
  const extent = masks.reduce(
    (max, feature) => Math.max(max, feature.extent),
    1
  )
  const features = masks.map((feature) => ({
    ...feature,
    extent,
    loadGeometry: () => {
      const geometry = feature.loadGeometry()
      if (feature.extent !== extent)
        for (const ring of geometry)
          for (const point of ring) point._mult(extent / feature.extent)
      return geometry
    }
  }))
  const name = 'small_map_masks'
  function encode() {
    return gzipSync(
      fromVectorTileJs({
        layers: {
          ...layers,
          ...(features.length && {
            [name]: {
              name,
              version: 2,
              extent,
              length: features.length,
              feature: (i: number) => features[i]
            }
          })
        }
      })
    )
  }
  if (!features.length && !Object.keys(layers).length) return null
  let bytes = encode()
  // Reserve space for the independently tiled heat points.
  if (bytes.length > maskBudget) features.sort((a, b) => span(b) - span(a))
  while (bytes.length > maskBudget && features.length) {
    features.length = Math.floor(features.length * 0.9)
    bytes = encode()
  }
  if (covered) {
    for (const { properties } of features) {
      const id = String(properties.id)
      covered.add(id)
      const other = members.get(id)
      if (other) for (const member of other.split(',')) covered.add(member)
    }
  }
  return bytes
}

// Resolve membership after mask thinning, including members sharing a group outline.
export function markHeatShapes(
  bytes: Uint8Array,
  covered: Set<string>,
  zoom: number
) {
  const layer = decode(bytes).small_maps
  const features: VectorTileFeature[] = []
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i)
    const p = feature.properties
    if (typeof p.id === 'string') {
      const hasMask =
        covered.has(p.id) || covered.has(p.id.slice(p.id.lastIndexOf('/') + 1))
      delete p.id
      const shortSide = Math.min(Number(p.width), Number(p.height)) * 2 ** zoom
      if (hasMask && shortSide >= 9) continue
      // The coverage shader sizes each point continuously. Mark only the
      // points that need to fade as their corresponding mask becomes visible.
      if (hasMask) p.heatShape = 'mask'
    }
    features.push(feature)
  }
  if (!features.length) return null
  return gzipSync(
    fromVectorTileJs({
      layers: {
        small_maps: {
          name: layer.name,
          version: layer.version,
          extent: layer.extent,
          length: features.length,
          feature: (i) => features[i]
        }
      }
    })
  )
}

if (process.argv[1] === import.meta.filename) {
  const [mapsPath, indexPath, detailPath, outputPath, pointsPath] =
    process.argv.slice(2)
  const dimensions = await readTileData(mapsPath)
  const db = new DatabaseSync(outputPath)
  const hasMasks = existsSync(indexPath)
  if (hasMasks) db.prepare('ATTACH DATABASE ? AS heat').run(indexPath)
  db.prepare('ATTACH DATABASE ? AS detail').run(detailPath)
  const hasPoints = existsSync(pointsPath)
  if (hasPoints) db.prepare('ATTACH DATABASE ? AS points').run(pointsPath)
  const metadataSource = hasMasks ? 'heat' : hasPoints ? 'points' : 'detail'
  db.exec(`
  CREATE TABLE metadata AS SELECT * FROM ${metadataSource}.metadata;
  CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB,
    PRIMARY KEY (zoom_level, tile_column, tile_row)) WITHOUT ROWID;
  BEGIN;
`)
  const insert = db.prepare('INSERT INTO tiles VALUES (?, ?, ?, ?)')
  // Joining the two MBTiles views directly can materialize and scan both sets of blobs.
  const coordinates = db.prepare(`
    SELECT zoom_level, tile_column, tile_row FROM detail.tiles
    ${hasMasks ? 'UNION SELECT zoom_level, tile_column, tile_row FROM heat.tiles' : ''}
    ${hasPoints ? 'UNION SELECT zoom_level, tile_column, tile_row FROM points.tiles' : ''}
  `)
  const lookup = (schema: 'heat' | 'detail' | 'points') =>
    db.prepare(
      `SELECT tile_data FROM ${schema}.tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?`
    )
  const indexTile = hasMasks ? lookup('heat') : undefined
  const detailTile = lookup('detail')
  const pointTile = hasPoints ? lookup('points') : undefined
  for (const tile of coordinates.iterate()) {
    const key = [tile.zoom_level, tile.tile_column, tile.tile_row]
    const points = pointTile?.get(...key)?.tile_data as Uint8Array | undefined
    const covered = new Set<string>()
    let data = mergeTile(
      (indexTile?.get(...key)?.tile_data as Uint8Array | undefined) ?? null,
      (detailTile.get(...key)?.tile_data as Uint8Array | undefined) ?? null,
      Number(tile.zoom_level),
      dimensions,
      points && covered
    )
    const marked =
      points && markHeatShapes(points, covered, Number(tile.zoom_level))
    if (marked) {
      const packed = fitHeatPointTile(marked)
      // MVT layers are repeated protobuf fields and can be concatenated directly.
      data = data
        ? gzipSync(Buffer.concat([gunzipSync(data), gunzipSync(packed)]))
        : packed
    }
    if (data && data.length > 500_000)
      throw new Error('Oversized tile at ' + key.join('/'))
    if (data?.length) insert.run(...key, data)
  }
  db.exec('COMMIT')
  db.close()
}
