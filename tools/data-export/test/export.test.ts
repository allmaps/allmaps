import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { PGlite } from '@electric-sql/pglite'
import { postgis } from '@electric-sql/pglite-postgis'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { drizzle } from 'drizzle-orm/pglite'
import { relations } from '@allmaps/db'
import { queryMaps, thumbnailProcessorVersion } from '@allmaps/api-shared/db'
import { refreshMapColorInputs } from '@allmaps/api-shared/map-processes'
import { mapProcessors } from '@allmaps/api-shared/processing'
import { yearProcessor } from '@allmaps/iiif-inspector'
import { parseDataExportEnv } from '@allmaps/env/data-export'

import { exportData } from '../src/export.ts'
import { readTileMaps } from '../src/read-tile-maps.ts'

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
    PUBLIC_THUMBNAILS_BASE_URL: 'https://example.org/thumbs',
    DATA_EXPORT_OUTPUT_DIR: full,
    DATA_EXPORT_BATCH_SIZE: 1
  })
  assert.equal(env.DATA_EXPORT_MODE, 'full')

  await database.exec(`
    create extension postgis;
    create table maps (
      image_id text, checksum text, image_checksum text, created_at timestamptz,
      updated_at timestamptz, data jsonb, geo_mask geometry, scale float,
      area float, latest boolean, id text, version integer, archived boolean,
      resource_mask geometry
    );
    insert into maps
    select 'image', 'checksum', 'image-checksum', now(), now() - n * interval '1 day',
      jsonb_build_object('id', 'map-' || n, 'version', 3, 'gcps', '{}'::jsonb,
        'resource', '{"uri":"https://example.org/image","type":"ImageService3","width":100,"height":100}'::jsonb,
        'resourceMask', '[[0,0],[100,0],[100,100],[0,100]]'::jsonb),
      case when n <> 3 then ST_MakeEnvelope(4, 52, 4.01, 52.01, 4326) end,
      100, 2000000, n <> 4, 'map-' || n, 1, false, ST_MakeEnvelope(0,0,100,100)
    from generate_series(1,4) as n;
  `)
  await database.exec(`
    create schema iiif;
    create table iiif.images (
      id text, uri text, embedded boolean, domain text, checksum text,
      width integer, height integer, archived boolean
    );
    create table iiif.canvases_images (image_id text, canvas_id text);
    create table iiif.canvases (id text, uri text, label jsonb);
    create table iiif.manifests_canvases (canvas_id text, manifest_id text);
    create table iiif.manifests (id text, uri text, label jsonb, checksum text);
    create table iiif.derived_metadata (
      image_id text, canvas_id text, manifest_id text, kind text, value jsonb,
      source_checksum text, processor_version integer, computed_at timestamptz default now()
    );
    create table map_derived_metadata (
      image_id text, map_id text, kind text, value jsonb, input_checksum text,
      processor_version integer, computed_at timestamptz, primary key (image_id, map_id, kind)
    );
    create table organization_urls (url text, type text, organization_id text);
    create table organizations (id text, name text, homepage text, slug text, plan text);
    insert into iiif.images values ('image','https://example.org/image',false,'example.org','image-checksum',100,100,false);
    insert into iiif.canvases values ('canvas','https://example.org/canvas',null);
    insert into iiif.manifests values ('manifest','https://example.org/manifest',null,'manifest-checksum');
    insert into iiif.canvases_images values ('image','canvas');
    insert into iiif.manifests_canvases values ('canvas','manifest');
    insert into iiif.derived_metadata values
      ('image',null,null,'thumbnails','{"sizes":[{"size":200,"width":200,"height":150}]}',
       'image-checksum',${thumbnailProcessorVersion},now()),
      (null,null,'manifest','year','1895','manifest-checksum',${yearProcessor.version},now());
    insert into map_derived_metadata
      select 'image', id, 'analysis', '{"summary":{"warnings":["test"],"errors":[]}}'::jsonb,
        case when id = 'map-1' then checksum else 'stale' end,
        ${mapProcessors.analysis.version}, now() from maps;
    insert into organization_urls values ('example.org','domain','org');
    insert into organizations values ('org','Example',null,'example','supporter'),
      ('other','Other',null,'other',null),('lab','Lab',null,'lab','innovator');
    insert into organization_urls values ('other.org','domain','other'), ('lab.org','domain','lab');
  `)
  const db = drizzle({ client: database, relations })
  await refreshMapColorInputs(db, 'image')
  await database.exec(`
    update map_derived_metadata set computed_at = now(),
      value = '[{"rgb":[1,2,3],"share":0.12345}]'
    where kind = 'prominentColors' and map_id = 'map-1';
  `)

  const api = await queryMaps(
    env.ANNOTATIONS_BASE_URL,
    env.PUBLIC_THUMBNAILS_BASE_URL,
    db,
    {},
    { format: 'geojson', singular: false, resultScope: 'complete' }
  )
  const expected = JSON.parse(JSON.stringify(api)).features.map(
    (feature: { properties: { _allmaps: unknown } }) =>
      feature.properties._allmaps
  )
  assert.equal(expected[0].year, 1895)
  assert.equal(
    expected[0].image.thumbnail[0].id,
    'https://example.org/thumbs/image/200.webp'
  )
  assert.deepEqual(expected[0].analysis, { warnings: ['test'], errors: [] })
  assert.deepEqual(expected[0].prominentColors, [
    { rgb: [1, 2, 3], share: 0.123 }
  ])
  assert.equal(expected[1].analysis, undefined)
  assert.equal(expected[1].prominentColors, undefined)

  // Both export modes must leave out archived maps and archived images.
  await database.exec(`
    insert into iiif.images values
      ('old-image','https://example.org/old',false,'example.org','old',100,100,true);
    insert into maps
    select image_id, checksum, image_checksum, created_at, updated_at, data,
      geo_mask, scale, area, latest, 'archived-map', version, true, resource_mask
    from maps where id = 'map-1';
    insert into maps
    select 'old-image', checksum, 'old', created_at, updated_at, data,
      geo_mask, scale, area, latest, 'old-image-map', version, false, resource_mask
    from maps where id = 'map-1';
  `)

  await exportData({
    ...env,
    DATA_EXPORT_MODE: 'pmtiles',
    DATA_EXPORT_OUTPUT_DIR: tiles
  })
  const filename = 'maps-flattened.geojson'
  const inputs = [filename, 'maps.ndjson', 'organizations.json']
  assert.deepEqual(
    JSON.parse(await readFile(join(tiles, 'organizations.json'), 'utf8')),
    [
      { id: 'org', name: 'Example', slug: 'example', plan: 'supporter' },
      { id: 'lab', name: 'Lab', slug: 'lab', plan: 'innovator' },
      { id: 'other', name: 'Other', slug: 'other', plan: null }
    ]
  )
  assert.deepEqual((await readdir(tiles)).sort(), inputs)
  const input = await readFile(join(tiles, filename), 'utf8')
  const { features } = JSON.parse(input)
  assert.equal(features.length, 2)
  assert.equal(features[0].properties.mapId, 'map-1')
  assert.equal(features[0].tippecanoe.layer, 'masks_city')
  assert.equal(features[0].geometry.type, 'Polygon')
  assert.equal(features[0].properties.year, 1895)
  assert.equal(features[0].properties.organizationId, 'org')
  assert.equal(features[0].properties.organizationName, 'Example')
  assert.equal(features[0].properties.isPartner, true)
  assert.equal(features[0].properties.hasAnalysisIssues, true)
  assert.equal(features[0].properties.hasThumbnail, true)
  assert.equal(features[0].properties.prominentColor, '#010203')
  assert.equal(features[1].properties.hasThumbnail, true)
  assert.ok(!('hasAnalysisIssues' in features[1].properties))
  assert.ok(!('prominentColor' in features[1].properties))

  await exportData(env)
  for (const name of inputs) {
    assert.equal(
      await readFile(join(tiles, name), 'utf8'),
      await readFile(join(full, name), 'utf8')
    )
  }
  for (const path of [full, join(full, 'organizations', 'example')]) {
    const { files } = JSON.parse(
      await readFile(join(path, 'files.json'), 'utf8')
    )
    assert.ok(
      files.some(
        (file: { filename: string }) => file.filename === 'annotations.json'
      )
    )
    assert.equal(
      files.some(
        (file: { filename: string }) => file.filename === 'domains-counted.json'
      ),
      path === full
    )
    assert.equal(await readFile(join(path, filename), 'utf8'), input)
    const read = (name: string) => readFile(join(path, name), 'utf8')
    const lines = (text: string) =>
      text
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    const json = JSON.parse(await read('maps.json'))
    const geojson = JSON.parse(await read('maps.geojson'))
    for (const maps of [json, lines(await read('maps.ndjson'))]) {
      assert.deepEqual(
        maps.map((map: { _allmaps: unknown }) => map._allmaps),
        expected
      )
    }
    for (const features of [
      geojson.features,
      lines(await read('maps.geojsonl'))
    ]) {
      assert.deepEqual(
        features.map(
          (feature: { properties: { _allmaps: unknown } }) =>
            feature.properties._allmaps
        ),
        expected
      )
    }
  }

  await database.exec(
    "update organizations set name = '  ', plan = 'innovator' where id = 'org'"
  )
  await exportData({
    ...env,
    DATA_EXPORT_MODE: 'pmtiles',
    DATA_EXPORT_OUTPUT_DIR: tiles
  })
  const blank = JSON.parse(await readFile(join(tiles, filename), 'utf8'))
    .features[0].properties
  assert.equal(blank.organizationId, 'org')
  assert.equal(blank.organizationName, undefined)
  assert.equal(blank.isPartner, true)
})

test('tile layers keep only the newest flags when a map ID repeats', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'allmaps-tiles-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, 'maps.ndjson')
  const rows = [
    {
      id: 'a',
      _allmaps: { id: 'sheet', analysis: { warnings: [], errors: [] } }
    },
    { id: 'b' },
    {
      id: 'c',
      _allmaps: { id: 'sheet', analysis: { warnings: ['old'], errors: [] } }
    }
  ]
  await writeFile(file, rows.map((row) => JSON.stringify(row)).join('\n'))
  assert.deepEqual(await Array.fromAsync(readTileMaps(file)), rows.slice(0, 2))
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
  await writeFile(join(output, 'maps-bounds.pmtiles'), 'old bounds')
  await writeFile(join(output, 'partner-domains.json'), 'stale')
  await writeFile(join(output, 'maps-filter.json.gz'), 'old index')
  await writeFile(join(output, 'organizations.json'), '[{"id":"old"}]')
  upload('full')
  assert.equal(
    await readFile(join(destination, 'organizations.json'), 'utf8'),
    '[{"id":"old"}]'
  )
  assert.ok(!(await readdir(destination)).includes('partner-domains.json'))
  await writeFile(join(output, download), 'temporary input')
  await writeFile(join(output, 'maps.pmtiles'), 'updated')
  await writeFile(join(output, 'maps-bounds.pmtiles'), 'updated bounds')
  await writeFile(join(output, 'maps-filter.json.gz'), 'updated index')
  await writeFile(join(output, 'organizations.json'), '[]')
  upload('pmtiles')
  assert.equal(
    await readFile(join(destination, 'organizations.json'), 'utf8'),
    '[]'
  )
  const files = await readdir(destination)
  assert.ok(!files.includes('maps-filter.json.gz'))
  assert.ok(!files.includes('maps-bounds.pmtiles'))
  assert.equal(await readFile(join(destination, download), 'utf8'), 'weekly')
  assert.equal(
    await readFile(join(destination, 'maps.pmtiles'), 'utf8'),
    'updated'
  )
})
