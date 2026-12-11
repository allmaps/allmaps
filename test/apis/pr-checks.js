import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const lifecycle = {
  migrations: ['test/migrations.test.ts', 'test/migrations-storage.test.ts'],
  'release migrations': ['test/migrations-release.test.ts'],
  node: ['test/node.test.ts', 'test/node-startup.test.ts']
}

// Narrow only inputs with an identifiable set of consumers. Shared entry points,
// configuration and unrecognized files take the broad path.
const owners = [
  [
    /^packages\/api-shared\/src\/(thumbnails|thumbnail-source)\.ts$/,
    ['worker/', 'backfill', 'image-contains-maps', 'image-aliases']
  ],
  [
    /^apis\/annotations\/src\/routes\//,
    [
      'annotation-query',
      'apis',
      'archiving',
      'cache-policy',
      'image-aliases',
      'image-contains-maps',
      'lists',
      'map-year',
      'openapi',
      'pagination',
      'postgres-runner',
      'seed',
      'node'
    ],
    ['api-annotations']
  ],
  [
    /^packages\/api-shared\/src\/response-cache\.ts$/,
    ['response-cache'],
    ['api-shared', 'api-rest', 'api-annotations']
  ],
  [
    /^packages\/api-shared\/src\/elysia\/cache-policy\.ts$/,
    ['cache-policy', 'response-cache']
  ],
  [
    /^apis\/rest\/(src\/emails\/|emails\/|scripts\/emails\.ts$)/,
    ['email-render'],
    ['api-rest']
  ],
  [
    /^packages\/db\/src\/email-otp\.ts$/,
    ['email-otp'],
    ['db', 'api-rest', 'api-annotations']
  ],
  [/^packages\/db\/src\/oauth-proxy\.ts$/, ['oauth-proxy', 'google-auth']],
  [/^packages\/db\/src\/(auth-for-cli|cli-auth)\.ts$/, ['cli-login', 'auth']],
  [
    /^(packages\/api-shared\/src\/queries\/daily-domain-statistics|tools\/apis\/src\/statistics)\.ts$/,
    ['statistics-daily']
  ],
  [
    /^tools\/apis\/src\/(backfill|backfill-cli|thumbnail-backfill)\.ts$/,
    ['backfill', 'worker/thumbnails', 'worker/map-analysis']
  ],
  [
    /^apis\/rest\/src\/routes\/projections\.ts$/,
    ['cache-policy', 'openapi'],
    ['api-rest']
  ],
  [
    /^(apis\/rest\/src\/routes\/map-processing|apis\/live\/src\/map-processing-publisher)\.ts$/,
    ['worker/thumbnails', 'worker/map-analysis', 'openapi']
  ],
  [/^apps\/editor\/src\/lib\/shared\/(api|fetch)\.ts$/, ['image-aliases']],
  [
    /^workers\/iiif-processing\/src\//,
    ['worker/', 'image-aliases', 'image-contains-maps'],
    ['iiif-processing']
  ]
]

function findSuites(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return findSuites(path)
    return path.endsWith('.test.ts') ? [path.replace('test/apis/', '')] : []
  })
}

export function selectChecks(paths, suites) {
  const tests = new Set()
  const targets = new Set()
  let allApiTargets = false
  let api = false
  let release = false
  let testTypes = false
  let broad = false
  for (const path of paths) {
    if (/(^|\/)README\.md$/.test(path) || path === '.github/API_RELEASES.md')
      continue
    // UI components and their browser tests are outside the API build and test graph.
    if (/^(packages\/ui|apps\/(viewer|console))\/(src|test)\//.test(path))
      continue
    const suite =
      path.startsWith('test/apis/') && path.slice('test/apis/'.length)
    if (suites.includes(suite)) {
      tests.add(suite)
      testTypes = true
      continue
    }
    if (
      /^scripts\/(api-release(?:\.test)?\.ts|hyperdrive-config(?:\.test)?\.ts|wrangler-deploy\.ts|tsconfig\.release\.json)$/.test(
        path
      )
    ) {
      release = true
      continue
    }
    const owner = owners.find(([pattern]) => pattern.test(path))
    if (owner) {
      api = true
      if (owner[2]) {
        for (const target of owner[2]) targets.add(target)
      } else allApiTargets = true
      for (const name of owner[1]) {
        if (name === 'worker/') {
          for (const file of suites.filter((s) => s.startsWith('worker/')))
            tests.add(file)
        } else {
          const file = (name.includes('/') ? name : 'test/' + name) + '.test.ts'
          if (suites.includes(file)) tests.add(file)
          else broad = true // An owner was deleted or renamed in this checkout.
        }
      }
      continue
    }
    broad = true
  }
  if (broad) {
    for (const suite of suites) tests.add(suite)
    api = true
    release = true
    allApiTargets = true
  }
  const jobs = []
  if (api || release || testTypes)
    jobs.push({
      name: 'static',
      api,
      release: release && !broad,
      testTypes: testTypes && !allApiTargets,
      targets: allApiTargets ? [] : [...targets].sort()
    })
  if (broad) jobs.push({ name: 'bundles', release: true })
  for (const [name, files] of Object.entries(lifecycle)) {
    const selected = files.filter((file) => tests.delete(file))
    if (selected.length) jobs.push({ name, files: selected })
  }
  const files = [...tests].sort()
  // Keep small changes on a single runner. A broad change still fans out.
  const shards = Math.min(8, Math.ceil(files.length / 5))
  // Approximate file times on the Arm runner, including import and setup.
  const slow = {
    'test/image-contains-maps.test.ts': 21,
    'test/archiving.test.ts': 15,
    'test/pagination.test.ts': 12,
    'test/postgres-runner.test.ts': 11,
    'test/seed.test.ts': 11,
    'test/organization-role-migration.test.ts': 11,
    'worker/thumbnails.test.ts': 11,
    'test/oauth-proxy.test.ts': 10,
    'test/image-aliases.test.ts': 10,
    'test/backfill.test.ts': 10,
    'worker/import-resource.test.ts': 8,
    'test/lists.test.ts': 8,
    'test/auth.test.ts': 8
  }
  const weight = (file) => slow[file] ?? 4
  const partitions = Array.from({ length: shards }, (_, i) => ({
    name: 'integration ' + (i + 1),
    files: [],
    seconds: 0
  }))
  for (const file of files.sort((a, b) => weight(b) - weight(a))) {
    const next = partitions.reduce((best, lane) =>
      lane.seconds < best.seconds ? lane : best
    )
    next.files.push(file)
    next.seconds += weight(file)
  }
  for (const { name, files } of partitions) jobs.push({ name, files })
  if (broad) for (const job of jobs) job.fullWorkspace = true
  return jobs
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [base, head, lane] = process.argv.slice(2)
  const paths = execFileSync(
    'git',
    ['diff', '--name-only', '--no-renames', '-z', base, head, '--'],
    { encoding: 'utf8' }
  )
    .split('\0')
    .filter(Boolean)
  const suites = ['test', 'worker'].flatMap((dir) =>
    findSuites('test/apis/' + dir)
  )
  const jobs = selectChecks(paths, suites)
  if (lane) {
    const job = jobs.find((job) => job.name === lane)
    console.log('enabled=' + Boolean(job))
    // Actions evaluates fromJSON in step env even when the lane is skipped.
    console.log('config=' + JSON.stringify(job ?? {}))
  } else console.log(JSON.stringify(jobs))
}
