import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import {
  planPullRequest,
  precommitTasks,
  workspaceFilters
} from './precommit.js'

const viewer = 'apps/viewer/src/change.ts'
const consoleApp = 'apps/console/test/change.test.ts'
const ui = 'packages/ui/src/lib/geocoder.ts'

test('select changed workspaces and their consumers once', () => {
  assert.deepEqual(workspaceFilters([viewer, consoleApp]), [
    '--filter=...@allmaps/viewer',
    '--filter=...@allmaps/console'
  ])
  assert.deepEqual(workspaceFilters([ui, 'packages/ui/README.md', viewer]), [
    '--filter=...@allmaps/ui',
    '--filter=...@allmaps/viewer'
  ])
})

test('retain full scope for empty diffs, configuration and unknown consumers', () => {
  assert.deepEqual(workspaceFilters([]), [])
  for (const path of [
    'apps/viewer/package.json',
    'apps/console/turbo.json',
    'apps/viewer-other/src/change.ts',
    'apps/editor/src/change.ts',
    'packages/ui/package.json',
    'packages/ui/turbo.json',
    'packages/transform/src/change.ts',
    'pnpm-lock.yaml'
  ]) {
    assert.deepEqual(workspaceFilters([viewer, path]), [], path)
  }
})

test('delegate only the API test suite and only when its workflow covers the diff', () => {
  const tasks = ['lint', 'types', 'test'].map((task) => ({
    taskId: '@allmaps/test-apis#' + task,
    task,
    command: 'pnpm run ' + task,
    directory: 'test/apis'
  }))
  /** @param {string[]} paths */
  const selected = (paths) =>
    planPullRequest(paths, tasks).flatMap((job) => job.tasks)
  const all = tasks.map((task) => task.taskId)
  for (const path of [
    ui,
    'pnpm-lock.yaml',
    'test/apis/test/node.test.ts',
    'apis/rest/src/app.ts'
  ]) {
    assert.deepEqual(selected([viewer, path]), all.slice(0, 2))
  }
  assert.deepEqual(selected(['scripts/precommit.js']), all)
  assert.deepEqual(selected(Array(300).fill(ui)), all)
  assert.deepEqual(selected([]), all)
})

test('split the real UI task graph without losing consumers or generated docs', () => {
  const tasks = precommitTasks([ui])
  const jobs = planPullRequest([ui], tasks)
  const selected = jobs.flatMap((job) => job.tasks)
  const expected = tasks
    .filter(
      (task) =>
        task.command !== '<NONEXISTENT>' &&
        task.taskId !== '@allmaps/test-apis#test'
    )
    .map((task) => task.taskId)
  assert.deepEqual(selected.sort(), expected.sort())
  /** @param {string} id */
  const group = (id) =>
    jobs.find((job) => job.tasks.includes('@allmaps/' + id))?.name ?? ''
  assert.equal(group('ui#test'), 'ui')
  assert.equal(group('editor#types'), 'types')
  assert.equal(group('editor#check'), 'check')
  assert.equal(group('editor#build'), group('editor#test'))
  assert.match(group('docs#build'), /^apps-/)
  assert.equal(group('annotation#documentation'), 'packages')
  assert.equal(group('tools-iiif-server#test'), 'tools')
  assert.equal(jobs.filter((job) => job.name.startsWith('apps-')).length, 3)
})

test('isolated API tests build the processing worker dependencies', () => {
  const { tasks } = JSON.parse(
    execFileSync(
      'pnpm',
      ['exec', 'turbo', 'run', '@allmaps/test-apis#test', '--dry=json'],
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
    )
  )
  const builds = new Set()
  for (const task of tasks) builds.add(task.taskId)
  assert.ok(builds.has('@allmaps/analyze#build'))
  assert.ok(builds.has('@allmaps/prominent-colors#build'))
})

test('pushes and merge groups run the complete validation', () => {
  for (const event of ['push', 'merge_group']) {
    const output = execFileSync(
      process.execPath,
      ['scripts/precommit.js', '--plan'],
      {
        env: { ...process.env, GITHUB_EVENT_NAME: event },
        encoding: 'utf8'
      }
    )
    assert.deepEqual(JSON.parse(output.slice('matrix='.length)), {
      include: [{ name: 'full', tasks: ['precommit'] }]
    })
  }
})
