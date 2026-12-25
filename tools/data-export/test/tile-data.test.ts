import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareTileData, sourceBands } from '../src/tile-data.ts'
import { createHeatIndex } from '../src/heat-points.ts'

test('count each map once per image and per manifest, using the largest membership', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'allmaps-sources-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'maps.ndjson')
  function map(id: string, image: string, ...manifests: string[]) {
    return JSON.stringify({
      id,
      geoMask: {
        coordinates: [
          [
            [0, 0],
            [1, 1],
            [0, 0]
          ]
        ]
      },
      resource: {
        id: image,
        partOf: manifests.map((id) => ({
          type: 'Canvas',
          partOf: [{ type: 'Manifest', id }]
        }))
      }
    })
  }
  await writeFile(
    path,
    [
      map('a', '1', 'small', 'big', 'big'),
      map('a', '2', 'big'),
      map('b', '1', 'big'),
      map('c', '3', 'big'),
      map('d', '4')
    ].join('\n')
  )
  const data = await prepareTileData(path)
  assert.deepEqual(data.get('a')?.counts, {
    imageMapCount: 2,
    manifestMapCount: 3
  })
  assert.deepEqual(data.get('d')?.counts, {
    imageMapCount: 1,
    manifestMapCount: 0
  })
  assert.deepEqual(sourceBands(data.get('a')?.counts), {
    imageMapCount: 2,
    manifestMapCount: 2
  })
  assert.deepEqual(
    [0, 1, 2, 9, 10, 49, 50, 99, 100, 139].map(
      (manifestMapCount) =>
        sourceBands({ imageMapCount: 1, manifestMapCount }).manifestMapCount
    ),
    [0, 1, 2, 2, 10, 10, 50, 50, 100, 100]
  )
})

test('coincident heat points stay separate across source groups', () => {
  const index = createHeatIndex()
  for (const [imageMapCount, manifestMapCount] of [
    [1, 10],
    [2, 10],
    [1, 50],
    [1, 10]
  ]) {
    Array.from(
      index.add({
        longitude: 0,
        latitude: 0,
        width: 0.1,
        height: 0.1,
        imageMapCount,
        manifestMapCount
      })
    )
  }
  const cells = Array.from(index.aggregates(), (line) =>
    JSON.parse(line)
  ).filter((cell) => cell.tippecanoe.minzoom === 0)
  assert.deepEqual(
    cells.map(({ properties: p }) => [
      p.imageMapCount,
      p.manifestMapCount,
      p.weight
    ]),
    [
      [1, 10, 2],
      [2, 10, 1],
      [1, 50, 1]
    ]
  )
})
