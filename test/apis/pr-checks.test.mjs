import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { selectChecks } from './pr-checks.mjs'

const cache = 'test/response-cache.test.ts'
const email = 'test/email-otp.test.ts'
const suites = [
  cache,
  email,
  'test/node.test.ts',
  'test/migrations.test.ts',
  'test/migrations-release.test.ts'
]
const files = (jobs) => jobs.flatMap((job) => job.files ?? []).sort()

test('combines production and test changes once, including directly edited lifecycle suites', () => {
  const jobs = selectChecks(
    [
      'packages/api-shared/src/response-cache.ts',
      'test/apis/' + cache,
      'test/apis/' + email,
      'test/apis/test/node.test.ts'
    ],
    suites
  )
  assert.deepEqual(files(jobs), [cache, email, 'test/node.test.ts'].sort())
  assert.equal(jobs.find((job) => job.name === 'static').api, true)
})

test('keeps new inputs, deleted suites and shared fixtures on the broad path', () => {
  for (const path of [
    'apis/rest/src/new.ts',
    'test/apis/test/deleted.test.ts',
    'test/apis/test/helpers/context.ts',
    '.github/workflows/api-release.yml'
  ]) {
    assert.deepEqual(files(selectChecks([path], suites)), [...suites].sort())
  }
})

test('release-only changes keep release validation and documentation needs no suites', () => {
  assert.deepEqual(selectChecks(['scripts/api-release.ts'], suites), [
    { name: 'static', api: false, release: true, testTypes: false, targets: [] }
  ])
  assert.deepEqual(selectChecks(['test/apis/README.md'], suites), [])
})

test('skipped lanes still provide valid JSON for GitHub Actions', () => {
  const script = import.meta.filename.replace(/\.test(\.m?js)$/, '$1')
  const output = execFileSync(
    process.execPath,
    [script, 'HEAD', 'HEAD', 'integration 1'],
    { cwd: new URL('../../', import.meta.url), encoding: 'utf8' }
  )
  assert.equal(output.trim(), 'enabled=false\nconfig={}')
})

test('keeps template and database-backed mailbox checks independent and combines mixed changes', () => {
  const renderer = 'test/email-render.test.ts'
  const inventory = [...suites, renderer]
  const template = 'apis/rest/src/emails/render.ts'
  const limiter = 'packages/db/src/email-otp.ts'
  const ui = 'packages/ui/src/button.svelte'
  assert.deepEqual(files(selectChecks([ui, template], inventory)), [renderer])
  assert.deepEqual(files(selectChecks([limiter], inventory)), [email])
  const jobs = selectChecks(
    [limiter, template, 'scripts/api-release.ts'],
    inventory
  )
  assert.deepEqual(files(jobs), [email, renderer])
  assert.deepEqual(
    jobs.find((job) => job.name === 'static'),
    {
      name: 'static',
      api: true,
      release: true,
      testTypes: false,
      targets: ['api-annotations', 'api-rest', 'db']
    }
  )
  assert.deepEqual(files(selectChecks([template], suites)), [...suites].sort())
})

test('processing changes also cover API behavior that consumes Worker results', () => {
  const affected = [
    'worker/queue.test.ts',
    'worker/thumbnails.test.ts',
    'test/image-aliases.test.ts',
    'test/image-contains-maps.test.ts'
  ]
  const jobs = selectChecks(
    ['workers/iiif-processing/src/worker.ts'],
    [...suites, ...affected]
  )
  assert.deepEqual(files(jobs), affected.sort())
  assert.deepEqual(jobs.find((job) => job.name === 'static').targets, [
    'iiif-processing'
  ])
})

test('runs every discovered file exactly once across a broad PR, including both native suites', () => {
  const inventory = [
    ...suites,
    'test/node-startup.test.ts',
    'test/migrations-storage.test.ts',
    ...Array.from({ length: 40 }, (_, i) => `test/case-${i}.test.ts`)
  ]
  const jobs = selectChecks(['.github/workflows/api-release.yml'], inventory)
  assert.deepEqual(files(jobs), inventory.toSorted())
  assert.deepEqual(jobs.find((job) => job.name === 'node').files, [
    'test/node.test.ts',
    'test/node-startup.test.ts'
  ])
  assert.equal(
    jobs.filter((job) => job.name.startsWith('integration ')).length,
    8
  )
  assert.equal(jobs.find((job) => job.name === 'static').api, true)
  assert.deepEqual(
    jobs.filter((job) => job.release).map((job) => job.name),
    ['bundles']
  )
  assert.ok(jobs.every((job) => job.fullWorkspace))
})
