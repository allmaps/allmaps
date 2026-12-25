import assert from 'node:assert/strict'
import { test } from 'node:test'
import { useAffected } from './precommit.js'

const viewer = 'apps/viewer/src/change.ts'
const consoleApp = 'apps/console/test/change.test.ts'

test('limit checks to Viewer, Console or both', () => {
  assert.ok(useAffected([viewer]))
  assert.ok(useAffected([consoleApp]))
  assert.ok(useAffected([viewer, consoleApp]))
})

test('run all checks for empty diffs, configuration or changes outside the allowlist', () => {
  assert.equal(useAffected([]), false)
  for (const path of [
    'apps/viewer/package.json',
    'apps/console/turbo.json',
    'apps/viewer-other/src/change.ts',
    'apps/editor/src/change.ts',
    'packages/transform/src/change.ts',
    'pnpm-lock.yaml'
  ]) {
    assert.equal(useAffected([viewer, path]), false, path)
  }
})
