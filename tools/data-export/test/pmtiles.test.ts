import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { FileSource, PMTiles } from 'pmtiles'

test('point-only heat input preserves density, outlines and catalog details', async (t) => {
  for (const command of ['tippecanoe', 'tile-join']) {
    const { error } = spawnSync(command, ['--version'])
    if (error && 'code' in error && error.code === 'ENOENT')
      return t.skip('Requires ' + command)
  }
  const directory = await mkdtemp(join(tmpdir(), 'allmaps-pmtiles-'))
  t.after(() => rm(directory, { recursive: true, force: true }))

  // Under one pixel at zoom 10, but large enough for an outline at zoom 14.
  const ring = [
    [1, 1],
    [1.0005, 1],
    [1.0005, 1.0005],
    [1, 1.0005],
    [1, 1]
  ]
  const geometry = { type: 'Polygon', coordinates: [ring] }
  const resource = { id: 'https://example.org/image' }
  const organizations = ['library', 'partner']
  const maps = organizations.map((organizationId) => ({
    id: 'https://annotations.allmaps.org/maps/' + organizationId,
    resourceId: resource.id,
    modified: 1,
    area: 3000,
    organizationId,
    isPartner: organizationId === 'partner'
  }))
  await writeFile(
    join(directory, 'maps.ndjson'),
    maps
      .map(({ id }) => JSON.stringify({ id, resource, geoMask: geometry }))
      .join('\n')
  )
  await writeFile(
    join(directory, 'maps-flattened.geojson'),
    JSON.stringify({
      type: 'FeatureCollection',
      features: maps.map((properties) => ({
        type: 'Feature',
        properties,
        geometry
      }))
    })
  )
  execFileSync('./scripts/pmtiles.sh', {
    cwd: new URL('../', import.meta.url),
    env: { PATH: process.env.PATH, DATA_EXPORT_OUTPUT_DIR: directory },
    stdio: 'pipe'
  })

  const bytes = await readFile(join(directory, 'maps.pmtiles'))
  const archive = new PMTiles(new FileSource(new File([bytes], 'maps.pmtiles')))
  async function layers(z: number, x: number, y: number) {
    const tile = await archive.getZxy(z, x, y)
    assert.ok(tile)
    return new VectorTile(new PbfReader(new Uint8Array(tile.data))).layers
  }
  const heat = await layers(0, 0, 0)
  function assertOrganizations(layer: (typeof heat)[string]) {
    const features = Array.from(
      { length: layer.length },
      (_, index) => layer.feature(index).properties
    )
    assert.deepEqual(
      features.map((feature) => feature.organizationId).sort(),
      organizations
    )
    return features
  }
  assertOrganizations(heat.small_maps)
  assert.equal(heat.small_map_masks, undefined)
  const outlines = await layers(14, 8237, 8146)
  const catalog = await layers(16, 0, 0)
  for (const layer of [outlines.masks_local, catalog.details]) {
    const features = assertOrganizations(layer)
    for (const { id, organizationId } of maps) {
      assert.equal(
        features.find((feature) => feature.id === id)?.organizationId,
        organizationId
      )
    }
  }
})
