import assert from 'node:assert/strict'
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
    { name: 'static', api: false, release: true, testTypes: false }
  ])
  assert.deepEqual(selectChecks(['test/apis/README.md'], suites), [])
})
