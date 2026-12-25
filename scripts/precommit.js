import { execFileSync } from 'node:child_process'

// Only include apps whose files aren't consumed by other workspaces.
const independentApps = ['viewer', 'console']

export function useAffected(paths) {
  return (
    paths.length > 0 &&
    paths.every((path) => {
      const [directory, app, file] = path.split('/')
      return (
        directory === 'apps' &&
        independentApps.includes(app) &&
        file &&
        file !== 'package.json' &&
        file !== 'turbo.json'
      )
    })
  )
}

function precommitOptions() {
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request') return []

  const base = 'HEAD^1'
  const head = 'HEAD'
  // Compare the PR merge with its first parent and check both sides of renames.
  const paths = execFileSync(
    'git',
    ['diff', '--name-only', '--no-renames', '-z', base, head],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
  )
    .split('\0')
    .filter(Boolean)

  if (!useAffected(paths)) return []

  process.env.TURBO_SCM_BASE = base
  process.env.TURBO_SCM_HEAD = head
  return ['--affected']
}

if (import.meta.main) {
  execFileSync(
    'pnpm',
    [
      'run',
      'precommit',
      ...precommitOptions(),
      '--continue=dependencies-successful',
      '--concurrency=4'
    ],
    { stdio: 'inherit' }
  )
}
