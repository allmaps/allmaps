import { spawnSync } from 'node:child_process'

const {
  name,
  api,
  release,
  testTypes,
  fullWorkspace,
  targets = [],
  files = []
} = JSON.parse(process.env.CHECKS)
const allWorkspaces = ['test-apis', 'editor', 'iiif-processing']
const workers = ['api-rest', 'api-annotations', 'iiif-processing']

function pnpm(...args) {
  console.log('::group::pnpm ' + args.join(' '))
  const result = spawnSync('pnpm', args, { stdio: 'inherit' })
  console.log('::endgroup::')
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

function filters(workspaces, dependencies = false) {
  return workspaces.flatMap((workspace) => [
    '--filter',
    '@allmaps/' + workspace + (dependencies ? '...' : '')
  ])
}

// Test type checks import the Editor client and use its generated types.
const scopedBuild = targets.length > 0 && !testTypes
const migrationEngine = name === 'migrations' || name === 'release migrations'
const bundleWorkers =
  name === 'bundles' || (api && !(name === 'static' && fullWorkspace))
const releaseOnly =
  release && !api && !bundleWorkers && !testTypes && !files.length
let install = allWorkspaces
if (scopedBuild) install = targets
else if (migrationEngine || releaseOnly) install = ['db']
// These suites import either the cache source directly or REST code and its
// generated email templates. Neither path uses the Editor or local API server.
const restSuites = ['test/email-render.test.ts', 'test/email-otp.test.ts']
const focused =
  files.length > 0 &&
  files.every(
    (file) =>
      file === 'test/response-cache.test.ts' || restSuites.includes(file)
  )
const direct = ['allmaps']
if (focused || migrationEngine) direct.push('test-apis')
if (migrationEngine || files.includes('test/email-otp.test.ts'))
  direct.push('tools-apis')
if (files.includes('test/email-otp.test.ts')) direct.push('tools-setup')
if (focused)
  install = files.some((file) => restSuites.includes(file)) ? ['api-rest'] : []
// The bundle job verifies the frozen installation on every broad PR. Other
// jobs can use the exact same installed tree restored from a successful run.
if (
  process.env.API_WORKSPACE_RESTORED !== 'true' ||
  name === 'bundles' ||
  name === 'full'
)
  pnpm(
    ...filters(fullWorkspace ? ['allmaps'] : direct),
    ...filters(fullWorkspace ? allWorkspaces : install, true),
    'install',
    '--frozen-lockfile'
  )
if (scopedBuild || migrationEngine || focused) {
  if (install.length)
    pnpm('exec', 'turbo', 'run', 'build', ...filters(install, true))
} else if (!releaseOnly) pnpm('build:apis')

if (name === 'full') pnpm('test:apis')
else if (migrationEngine || focused)
  pnpm('--filter', '@allmaps/test-apis', 'exec', 'vitest', 'run', ...files)
else if (files.length) pnpm('test:apis', ...files)

if (testTypes) pnpm('--filter', '@allmaps/test-apis', 'run', 'types')
if (api) {
  if (targets.length) pnpm(...filters(targets), 'run', 'types')
  else pnpm('types:apis')
}
if (bundleWorkers) {
  for (const worker of workers.filter(
    (w) => !targets.length || targets.includes(w)
  )) {
    const command =
      worker === 'iiif-processing'
        ? ['versions', 'upload', '--keep-vars']
        : ['deploy']
    pnpm(
      '--filter',
      '@allmaps/' + worker,
      'exec',
      'wrangler',
      ...command,
      '--dry-run',
      '--env',
      ''
    )
  }
}
if (release) {
  pnpm('test:release')
  pnpm('types:release')
}
