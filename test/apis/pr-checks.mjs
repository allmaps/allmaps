import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const lifecycle = {
  migrations: ['test/migrations.test.ts', 'test/migrations-release.test.ts'],
  node: ['test/node.test.ts']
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
    ]
  ],
  [/^packages\/api-shared\/src\/response-cache\.ts$/, ['response-cache']],
  [
    /^packages\/api-shared\/src\/elysia\/cache-policy\.ts$/,
    ['cache-policy', 'response-cache']
  ],
  [
    /^(apis\/rest\/(src\/emails\/|emails\/)|packages\/db\/src\/email-otp\.ts$)/,
    ['email-otp']
  ],
  [/^packages\/db\/src\/oauth-proxy\.ts$/, ['oauth-proxy', 'google-auth']],
  [/^packages\/db\/src\/(auth-for-cli|cli-auth)\.ts$/, ['cli-login', 'auth']],
  [
    /^(packages\/api-shared\/src\/queries\/daily-domain-statistics|tools\/apis\/src\/statistics)\.ts$/,
    ['statistics-daily']
  ],
  [
    /^tools\/apis\/src\/(backfill|backfill-cli|thumbnail-backfill)\.ts$/,
    ['backfill', 'worker/thumbnails']
  ],
  [/^apis\/rest\/src\/routes\/projections\.ts$/, ['cache-policy', 'openapi']],
  [
    /^(apis\/rest\/src\/routes\/thumbnails|apis\/live\/src\/thumbnail-publisher)\.ts$/,
    ['worker/thumbnails', 'openapi']
  ],
  [/^apps\/editor\/src\/lib\/shared\/(api|fetch)\.ts$/, ['image-aliases']],
  [
    /^workers\/iiif-processing\/src\//,
    ['worker/', 'image-aliases', 'image-contains-maps']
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
  let api = false
  let release = false
  let testTypes = false
  let broad = false
  for (const path of paths) {
    if (/(^|\/)README\.md$/.test(path) || path === '.github/API_RELEASES.md')
      continue
    // UI components and their browser tests are outside the API build and test graph.
    if (/^packages\/ui\/(src|test)\//.test(path)) continue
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
      for (const name of owner[1]) {
        if (name === 'worker/') {
          for (const file of suites.filter((s) => s.startsWith('worker/')))
            tests.add(file)
        } else {
          const file = (name.includes('/') ? name : 'test/' + name) + '.test.ts'
          if (!suites.includes(file))
            throw new Error('Missing API test suite: ' + file)
          tests.add(file)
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
  }
  const jobs = []
  if (api || release || testTypes)
    jobs.push({ name: 'static', api, release, testTypes: testTypes && !api })
  for (const [name, files] of Object.entries(lifecycle)) {
    const selected = files.filter((file) => tests.delete(file))
    if (selected.length) jobs.push({ name, files: selected })
  }
  const files = [...tests].sort()
  // Keep small changes on a single runner. A broad change still fans out.
  const shards = Math.min(4, Math.ceil(files.length / 5))
  for (let i = 0; i < shards; i++) {
    jobs.push({
      name:
        shards === 1 ? 'integration' : 'integration ' + (i + 1) + '/' + shards,
      files: files.filter((_, index) => index % shards === i)
    })
  }
  return jobs
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [base, head] = process.argv.slice(2)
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
  console.log('matrix=' + JSON.stringify(selectChecks(paths, suites)))
}
