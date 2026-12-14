import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { parseDataExportEnv } from '@allmaps/env/data-export'

import { exportData } from '../src/export.ts'

test('both modes generate identical tile input and only full writes downloads', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'allmaps-export-'))
  const tiles = join(directory, 'tiles')
  const full = join(directory, 'full')
  const database = await PGlite.create({ extensions: { postgis } })
  const socket = new PGLiteSocketServer({ db: database, port: 0 })
  await socket.start()
  t.after(async () => {
    await socket.stop()
    await database.close()
    await rm(directory, { recursive: true, force: true })
  })

  const env = parseDataExportEnv({
    DATABASE_URL: `postgresql://postgres@${socket.getServerConn()}/postgres`,
    DATA_EXPORT_OUTPUT_DIR: full,
    DATA_EXPORT_BATCH_SIZE: 1
  })
  assert.equal(env.DATA_EXPORT_MODE, 'full')

  // Only the maps table exists during the PMTiles run.
  await database.exec(`
    create extension postgis;
    create table maps (
      image_id text, checksum text, image_checksum text, created_at timestamptz,
      updated_at timestamptz, data jsonb, geo_mask geometry, scale float,
      area float, latest boolean
    );
    insert into maps
    select 'image', 'checksum', 'image-checksum', now(), now() - n * interval '1 day',
      jsonb_build_object('id', 'map-' || n, 'version', 3, 'gcps', '{}'::jsonb,
        'resource', '{"uri":"https://example.org/image","type":"ImageService3","width":100,"height":100}'::jsonb,
        'resourceMask', '[[0,0],[100,0],[100,100],[0,100]]'::jsonb),
      case when n <> 3 then ST_MakeEnvelope(4, 52, 4.01, 52.01, 4326) end,
      100, 2000000, n <> 4
    from generate_series(1,4) as n;
  `)
  await exportData({
    ...env,
    DATA_EXPORT_MODE: 'pmtiles',
    DATA_EXPORT_OUTPUT_DIR: tiles
  })
  const filename = 'maps-flattened.geojson'
  assert.deepEqual(await readdir(tiles), [filename])
  const input = await readFile(join(tiles, filename), 'utf8')
  const { features } = JSON.parse(input)
  assert.equal(features.length, 2)
  assert.equal(features[0].properties.mapId, 'map-1')
  assert.equal(features[0].tippecanoe.layer, 'masks_city')
  assert.equal(features[0].geometry.type, 'Polygon')

  await database.exec(`
    create schema iiif;
    create table iiif.images (id text, uri text, data jsonb, embedded boolean, domain text);
    create table iiif.canvases_images (image_id text, canvas_id text);
    create table iiif.canvases (id text, uri text, label jsonb);
    create table iiif.manifests_canvases (canvas_id text, manifest_id text);
    create table iiif.manifests (id text, uri text, label jsonb);
    create table organization_urls (url text, type text, organization_id text);
    create table organizations (id text, name text, homepage text, slug text, plan text);
    insert into iiif.images values ('image','https://example.org/image','{}',false,'example.org');
    insert into organization_urls values ('example.org','domain','org');
    insert into organizations values ('org','Example',null,'example','supporter');
  `)
  await exportData(env)
  for (const path of [full, join(full, 'organizations', 'example')]) {
    const { files } = JSON.parse(
      await readFile(join(path, 'files.json'), 'utf8')
    )
    assert.ok(
      files.some(
        (file: { filename: string }) => file.filename === 'annotations.json'
      )
    )
    assert.equal(await readFile(join(path, filename), 'utf8'), input)
  }
})

test('a PMTiles upload leaves the weekly download unchanged', async (t) => {
  const { error } = spawnSync('rclone', ['version'])
  if (error && 'code' in error && error.code === 'ENOENT') {
    return t.skip('Requires rclone')
  }

  const directory = await mkdtemp(join(tmpdir(), 'allmaps-upload-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const output = await mkdtemp(join(directory, 'output-'))
  const destination = join(directory, 'published')
  function upload(mode: string) {
    execFileSync('./scripts/upload.sh', {
      cwd: new URL('../', import.meta.url),
      env: {
        PATH: process.env.PATH,
        DATA_EXPORT_MODE: mode,
        DATA_EXPORT_OUTPUT_DIR: output,
        DATA_EXPORT_R2_DESTINATION: destination
      },
      stdio: 'pipe'
    })
  }

  const download = 'maps-flattened.geojson'
  await writeFile(join(output, download), 'weekly')
  await writeFile(join(output, 'maps.pmtiles'), 'old')
  upload('full')
  await writeFile(join(output, download), 'temporary input')
  await writeFile(join(output, 'maps.pmtiles'), 'updated')
  upload('pmtiles')
  assert.equal(await readFile(join(destination, download), 'utf8'), 'weekly')
  assert.equal(
    await readFile(join(destination, 'maps.pmtiles'), 'utf8'),
    'updated'
  )
})
