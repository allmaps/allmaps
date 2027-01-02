import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { minimatch } from 'minimatch'
import { parse } from 'yaml'

/** @typedef {{taskId: string, task: string, directory: string, command: string}} TurboTask */

const maxBuffer = 32 * 1024 * 1024
/** @type {string[]} */
const apiPaths = parse(
  readFileSync('.github/workflows/api-release.yml', 'utf8')
).on.pull_request.paths

// Only narrow changes with known consumers. Turbo includes all transitive
// dependents of UI, including Docs, which also reads the package README.
/** @param {string[]} paths */
export function workspaceFilters(paths) {
  const filters = new Set()
  for (const path of paths) {
    const [directory, workspace, file] = path.split('/')
    const app =
      directory === 'apps' && ['viewer', 'console'].includes(workspace)
    const ui = directory === 'packages' && workspace === 'ui'
    if (
      (!app && !ui) ||
      !file ||
      file === 'package.json' ||
      file === 'turbo.json'
    )
      return []
    filters.add('--filter=...@allmaps/' + workspace)
  }
  return [...filters]
}

/**
 * @param {string[]} paths
 * @param {TurboTask[]} tasks
 */
export function planPullRequest(paths, tasks) {
  // The APIs workflow selects suites (including none for UI-only changes).
  // Keep the full test when its path trigger might miss GitHub's 300-file cutoff.
  const apiWorkflow =
    paths.length < 300 &&
    paths.some((path) =>
      apiPaths.some((pattern) => minimatch(path, pattern, { dot: true }))
    )

  /** @type {Map<string, string[]>} */
  const jobs = new Map()
  const apps = new Map()
  for (const { taskId, task, directory, command } of tasks) {
    if (command === '<NONEXISTENT>') continue
    if (apiWorkflow && taskId === '@allmaps/test-apis#test') continue

    // Isolate type generation from app builds. Keep each app's tests with
    // its build and distribute apps across three runners.
    let name
    if (['lint', 'types', 'check'].includes(task)) name = task
    else if (directory.startsWith('apps/')) {
      if (!apps.has(directory)) apps.set(directory, 1 + (apps.size % 3))
      name = 'apps-' + apps.get(directory)
    } else if (directory === 'packages/ui') name = 'ui'
    else if (directory.startsWith('packages/')) name = 'packages'
    else if (taskId === '@allmaps/test-apis#test') name = 'api-tests'
    else name = 'tools'

    const group = jobs.get(name)
    if (group) group.push(taskId)
    else jobs.set(name, [taskId])
  }
  if (!jobs.size) throw new Error('Empty precommit plan')
  return Array.from(jobs, ([name, tasks]) => ({ name, tasks }))
}

/**
 * @param {string[]} paths
 * @returns {TurboTask[]}
 */
export function precommitTasks(paths) {
  const graph = execFileSync(
    'pnpm',
    [
      'exec',
      'turbo',
      'run',
      'precommit',
      '--dry=json',
      ...workspaceFilters(paths)
    ],
    { encoding: 'utf8', maxBuffer }
  )
  return JSON.parse(graph).tasks
}

function plan() {
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request')
    return [{ name: 'full', tasks: ['precommit'] }]

  // Compare the PR merge with its first parent and check both sides of renames.
  const paths = execFileSync(
    'git',
    ['diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD', '--'],
    { encoding: 'utf8', maxBuffer }
  )
    .split('\0')
    .filter(Boolean)
  return planPullRequest(paths, precommitTasks(paths))
}

if (import.meta.main) {
  if (process.argv[2] === '--plan') {
    console.log('matrix=' + JSON.stringify({ include: plan() }))
  } else {
    if (!process.env.TASKS) throw new Error('Missing precommit tasks')
    const tasks = JSON.parse(process.env.TASKS)
    execFileSync(
      'pnpm',
      [
        'exec',
        'turbo',
        'run',
        ...tasks,
        '--continue=dependencies-successful',
        '--concurrency=4'
      ],
      { stdio: 'inherit' }
    )
  }
}
