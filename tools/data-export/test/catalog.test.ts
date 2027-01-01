import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { tileIdToZxy, zxyToTileId } from 'pmtiles'
import { indexOutline } from '../src/index-outline.ts'
import { appendCatalog, catalogCell } from '../src/catalog.ts'
import { mapTitle } from '../src/tile-data.ts'

test('prefer meaningful canvas labels, keeping the complete manifest title as fallback', () => {
  const title = 'A complete description '.repeat(8).trim()
  const manifest = { type: 'Manifest', label: { en: [title] } }
  assert.equal(
    mapTitle([
      { type: 'Canvas', label: { en: ['Page 2'] }, partOf: [manifest] }
    ]),
    title
  )
  assert.equal(
    mapTitle([
      manifest,
      { type: 'Canvas', label: { en: ['  Atlas   van Amsterdam '] } }
    ]),
    'Atlas van Amsterdam'
  )
})

test('a dense group is fully paged, with distinct directory, totals and detail layers', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'allmaps-catalog-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'heat.mbtiles')
  const db = new DatabaseSync(path)
  t.after(() => db.close())
  db.exec('CREATE TABLE tiles (z INTEGER,x INTEGER,y INTEGER,data BLOB)')
  const ring = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0, 0]
  ]
  const features = Array.from({ length: 513 }, (_, i) => ({
    properties: {
      id:
        'https://annotations.allmaps.org/maps/' +
        i.toString(16).padStart(16, '0'),
      organizationId: i === 0 ? 'rumsey' : i === 1 ? 'partner' : undefined,
      organizationName: i === 0 ? 'David Rumsey Map Collection' : undefined,
      isPartner: i === 1,
      year: 1860,
      modified: 1,
      hasThumbnail: false
    },
    geometry: { type: 'Polygon', coordinates: [ring] }
  }))
  const file = join(dir, 'maps.geojson')
  const dataPath = join(dir, 'tile-data.json')
  await writeFile(
    file,
    JSON.stringify({ features: [...features, features[0]] })
  )
  await writeFile(
    dataPath,
    JSON.stringify([
      [
        features[0].properties.id,
        { title: 'Atlas van Amsterdam', resourceMask: 'AAAB' }
      ]
    ])
  )
  await appendCatalog(file, dataPath, path)
  function read(z: number, key: number, name: string) {
    const [, x, y] = tileIdToZxy(zxyToTileId(z, 0, 0) + key)
    const row = db
      .prepare('SELECT data FROM tiles WHERE z=? AND x=? AND y=?')
      .get(z, x, 2 ** z - 1 - y)
    assert.ok(row?.data instanceof Uint8Array)
    const layer = new VectorTile(new PbfReader(gunzipSync(row.data))).layers[
      name
    ]
    return Array.from(
      { length: layer.length },
      (_, i) => layer.feature(i).properties
    )
  }
  const totals = read(15, 400000001, 'totals')
  assert.deepEqual(
    totals.map(({ organizationId, n }) => [organizationId, n]),
    [
      ['rumsey', 1],
      ['partner', 1],
      [undefined, 511]
    ]
  )
  const index = read(15, catalogCell(ring).cell, 'catalog_v2')
  assert.equal(index.length, 512)
  assert.equal(index[0].parts, 1)
  assert.equal(index[0].page, 0)
  assert.equal(index[0].year, 1860)
  assert.equal(index[0].organizationId, 'rumsey')
  assert.equal(index[1].organizationId, 'partner')
  assert.equal(index[0].outline, undefined)
  const continuation = read(15, Number(index[0].start), 'catalog_v2')
  assert.equal(continuation.length, 1)
  assert.equal(continuation[0].page, 21)
  assert.equal(db.prepare('SELECT max(z) AS z FROM tiles').get()?.z, 16)
  const details = read(16, 0, 'details')
  assert.equal(details.length, 24)
  assert.equal(details[0].title, 'Atlas van Amsterdam')
  assert.equal(details[0].resourceMask, 'AAAB')
  assert.equal(details[0].organizationId, 'rumsey')
  assert.equal(details[0].organizationName, 'David Rumsey Map Collection')
  assert.equal(details[1].organizationId, 'partner')
  assert.equal(details[1].organizationName, undefined)
  assert.equal(details[2].organizationId, undefined)
  const last = read(16, 21, 'details')
  assert.equal(last.length, 9)
  assert.equal(last.at(-1)?.id, continuation[0].id)
  assert.equal(last[0].outline, JSON.stringify(ring))
})

test('the compact line removes redundant vertices while retaining the bounding box', () => {
  const ring = [
    [0, 0],
    [0.25, 0],
    [0.5, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0, 0]
  ]
  const { cell } = catalogCell(ring)
  const { line, fallback } = indexOutline(cell, ring)
  assert.equal(fallback, undefined)
  assert.equal(line.length, 5)
  assert.deepEqual(line[0], line.at(-1))
  assert.deepEqual(line, indexOutline(cell, [ring[0], ...ring.slice(3)]).line)
})
