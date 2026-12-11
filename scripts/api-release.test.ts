import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import {
  checkHealth,
  deploy as deployRelease,
  preflight as preflightRelease,
  releaseTarget,
  runCommand,
  waitForRailway
} from './api-release.ts'

const sha = 'a'.repeat(40)
const environment = {
  GITHUB_EVENT_NAME: 'push',
  GITHUB_RUN_ID: '12345',
  GITHUB_RUN_ATTEMPT: '2',
  GITHUB_REF: 'refs/heads/develop',
  GITHUB_SHA: sha,
  GITHUB_REPOSITORY: 'allmaps/allmaps',
  GITHUB_TOKEN: 'test-github-token',
  DATABASE_URL: 'postgresql://test:unused@database.invalid/test',
  CLOUDFLARE_ACCOUNT_ID: 'test-account',
  CLOUDFLARE_API_TOKEN: 'test-cloudflare-token',
  RAILWAY_PROJECT_ID: 'test-project',
  RAILWAY_ENVIRONMENT_ID: 'test-environment',
  RAILWAY_SERVICE_ID: 'test-service',
  RAILWAY_TOKEN: 'test-railway-token'
}
const noSleep = async () => {}
const developmentHyperdriveId = '1'.repeat(32)
const productionHyperdriveId = '2'.repeat(32)
const workflowFixture = (name: string, limit: number) => ({
  binding: 'PROCESS',
  name,
  class_name: 'IiifProcessing',
  concurrency: { limit }
})
const readFixtureConfig = (
  api: 'rest' | 'annotations' | 'iiif-processing'
) => ({
  name: api,
  workflows:
    api === 'iiif-processing' ? [workflowFixture('iiif-processing', 2)] : [],
  hyperdrive: [{ binding: 'HYPERDRIVE', id: productionHyperdriveId }],
  env: {
    dev: {
      name: `${api}-develop`,
      workflows:
        api === 'iiif-processing'
          ? [workflowFixture('iiif-processing-dev', 3)]
          : [],
      hyperdrive: [{ binding: 'HYPERDRIVE', id: developmentHyperdriveId }]
    }
  }
})
const preflight: typeof preflightRelease = (
  env,
  request,
  config = readFixtureConfig
) => preflightRelease(env, request, config)
const deploy: typeof deployRelease = (
  env,
  command,
  request,
  sleep,
  config = readFixtureConfig
) => deployRelease(env, command, request, sleep, config)

test('CI migration runs directly from TypeScript and fails before connecting without a URL', () => {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(
        new URL('../packages/db/src/migrate-ci.ts', import.meta.url)
      )
    ],
    { env: { CI: 'true', DATABASE_URL: '' }, encoding: 'utf8', timeout: 10_000 }
  )
  assert.equal(result.status, 1)
  assert.match(
    result.stderr,
    /Set DATABASE_URL to a direct PostgreSQL connection URL/
  )
  assert.doesNotMatch(
    result.stderr,
    /ERR_MODULE_NOT_FOUND|ERR_UNKNOWN_FILE_EXTENSION/
  )
})

test('deployment subprocesses never inherit the migration database URL', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'allmaps-release-command-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  // Execute the real subprocess boundary with an offline pnpm stand-in.
  writeFileSync(
    join(directory, 'pnpm'),
    `#!/usr/bin/env node
console.log(JSON.stringify({
  hasDatabaseUrl: Object.hasOwn(process.env, 'DATABASE_URL'),
  inherited: process.env.ALLMAPS_RELEASE_TEST_INHERITED,
  override: process.env.ALLMAPS_RELEASE_TEST_OVERRIDE,
  args: process.argv.slice(2)
}))
`,
    { mode: 0o755 }
  )
  const inherited = {
    DATABASE_URL: 'postgresql://migration:unused@database.invalid/test',
    ALLMAPS_RELEASE_TEST_INHERITED: 'preserved',
    ALLMAPS_RELEASE_TEST_OVERRIDE: 'parent'
  }
  const original = Object.fromEntries(
    Object.keys(inherited).map((name) => [name, process.env[name]])
  )
  t.after(() => {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })
  Object.assign(process.env, inherited)
  const args = ['exec', 'wrangler', 'deploy']
  for (const supplied of [{}, { DATABASE_URL: 'explicit-migration-secret' }]) {
    const childEnvironment = {
      ...supplied,
      PATH: `${directory}${delimiter}${process.env.PATH ?? ''}`,
      ALLMAPS_RELEASE_TEST_OVERRIDE: 'child'
    }
    const output = await runCommand(args, childEnvironment)
    assert.deepEqual(JSON.parse(output), {
      hasDatabaseUrl: false,
      inherited: 'preserved',
      override: 'child',
      args
    })
    assert.equal(process.env.DATABASE_URL, inherited.DATABASE_URL)
    assert.equal(childEnvironment.DATABASE_URL, supplied.DATABASE_URL)
  }
})

const success: typeof fetch = async (input, options) => {
  const url = String(input)
  if (url.includes('backboard.railway.com')) {
    assert.equal(
      (options?.headers as Record<string, string>)['Project-Access-Token'],
      environment.RAILWAY_TOKEN
    )
    const { query, variables } = JSON.parse(String(options?.body))
    return Response.json({
      data: query.includes('projectToken')
        ? {
            serviceInstance: { id: 'test-service-instance' },
            projectToken: {
              projectId: 'test-project',
              environmentId: 'test-environment'
            }
          }
        : { deployment: { id: variables.id, status: 'SUCCESS' } }
    })
  }
  if (url.includes('/hyperdrive/configs/')) {
    return Response.json({
      success: true,
      result: {
        id: url.split('/').at(-1),
        caching: { disabled: true },
        origin: {
          scheme: 'postgres',
          host: 'database.invalid',
          port: 5432,
          database: 'test'
        }
      }
    })
  }
  if (url.includes('/workflows/')) {
    if (options?.method === 'PUT')
      return Response.json({
        success: true,
        result: { version_id: 'workflow-version' }
      })
    return Response.json({
      success: true,
      result: {
        id: 'workflow-version',
        concurrency: { limit: url.includes('iiif-processing-dev') ? 3 : 2 }
      }
    })
  }
  if (url.includes('api.cloudflare.com'))
    return Response.json({ success: true, result: { bindings: [] } })
  if (url.includes('api.github.com')) return Response.json({ object: { sha } })
  return Response.json({ version: 'test-version' })
}

test('only branch pushes and manual branch releases can select deployment targets', () => {
  assert.deepEqual(releaseTarget(environment).workers, [
    'rest-develop',
    'annotations-develop',
    'iiif-processing-develop'
  ])
  assert.deepEqual(
    releaseTarget({ ...environment, GITHUB_REF: 'refs/heads/main' }).workers,
    ['rest', 'annotations', 'iiif-processing']
  )
  for (const ref of [
    'refs/heads/auto-migrate',
    'refs/tags/main',
    'refs/pull/1/merge'
  ])
    assert.throws(
      () => releaseTarget({ ...environment, GITHUB_REF: ref }),
      /only support/
    )
  assert.throws(
    () => releaseTarget({ ...environment, GITHUB_EVENT_NAME: 'pull_request' }),
    /require a push/
  )
  assert.throws(
    () => releaseTarget({ ...environment, GITHUB_SHA: 'main' }),
    /Invalid GITHUB_SHA/
  )
})

test('preflight checks credentials, target Workers, Railway token scope and the current head', async () => {
  const urls: string[] = []
  await preflight(environment, async (url, options) => {
    urls.push(String(url))
    return success(url, options)
  })
  assert.ok(urls.some((url) => url.includes('/rest-develop/settings')))
  assert.ok(urls.some((url) => url.includes('/annotations-develop/settings')))
  assert.ok(urls.at(-1)?.endsWith('/git/ref/heads/develop'))
  await assert.rejects(
    preflight({ ...environment, RAILWAY_SERVICE_ID: '' }, success),
    /Missing RAILWAY_SERVICE_ID/
  )
  await assert.rejects(
    preflight(
      { ...environment, RAILWAY_ENVIRONMENT_ID: 'wrong-environment' },
      success
    ),
    /does not match/
  )
  await assert.rejects(
    preflight(environment, async (url, options) =>
      String(url).endsWith('/settings')
        ? Response.json({ success: false })
        : success(url, options)
    ),
    /must exist before release/
  )
})

test('preflight permits unrelated changes after the tested commit and rejects stale or unverifiable releases', async () => {
  const head = 'b'.repeat(40)
  const docs = { status: 'modified', filename: 'apps/docs/public/_headers' }
  const compare = (overrides: Record<string, unknown>) =>
    preflight(environment, async (url, options) => {
      if (String(url).endsWith('/git/ref/heads/develop'))
        return Response.json({ object: { sha: head } })
      if (String(url).includes('/compare/')) {
        assert.ok(String(url).endsWith(`/compare/${sha}...${head}?per_page=1`))
        return Response.json({
          status: 'ahead',
          merge_base_commit: { sha },
          files: [docs],
          ...overrides
        })
      }
      return success(url, options)
    })

  await compare({})
  for (const filename of [
    'apis/rest/src/app.ts',
    'packages/db/.config',
    'package.json',
    'apps/viewer/package.json',
    '.github/workflows/api-release.yml'
  ])
    await assert.rejects(
      compare({ files: [docs, { status: 'modified', filename }] }),
      /release is stale/
    )
  await assert.rejects(
    compare({
      files: [
        {
          ...docs,
          status: 'renamed',
          previous_filename: 'apis/live/railway.json'
        }
      ]
    }),
    /release is stale/
  )
  await assert.rejects(compare({ status: 'diverged' }), /release is stale/)
  await assert.rejects(
    compare({ files: Array(300).fill(docs) }),
    /comparison is incomplete/
  )
  await assert.rejects(
    compare({ files: undefined }),
    /comparison is incomplete/
  )
})

const versionId = 'c41b92af-7c88-4ff7-acb5-b0546ad57e56'

function recordUpload(outputFile: string | undefined) {
  assert.ok(outputFile)
  writeFileSync(
    outputFile,
    [
      JSON.stringify({ type: 'wrangler-session' }),
      JSON.stringify({ type: 'version-upload', version_id: versionId }),
      ''
    ].join('\n')
  )
}

for (const branch of ['develop', 'main']) {
  test(`${branch} deploy uses the checkout, selects the right Workers and waits for the submitted Railway deployment`, async () => {
    const commands: string[][] = []
    const polledIds: string[] = []
    const healthUrls: string[] = []
    const workflowRequests: string[] = []
    const development = branch === 'develop'
    const workflowName = development ? 'iiif-processing-dev' : 'iiif-processing'
    const workflowUrl = `https://api.cloudflare.com/client/v4/accounts/test-account/workflows/${workflowName}`
    await deploy(
      {
        ...environment,
        GITHUB_REF: `refs/heads/${branch}`
      },
      async (args, env) => {
        commands.push(args)
        if (args.includes('upload')) recordUpload(env.WRANGLER_OUTPUT_FILE_PATH)
        return args.includes('up')
          ? JSON.stringify({ deploymentId: 'submitted-deployment' })
          : ''
      },
      async (url, options) => {
        if (String(url).includes('/workflows/')) {
          assert.equal(commands.length, 2)
          workflowRequests.push(`${options?.method ?? 'GET'} ${url}`)
          if (options?.method === 'PUT') {
            assert.deepEqual(JSON.parse(String(options.body)), {
              script_name: development
                ? 'iiif-processing-develop'
                : 'iiif-processing',
              class_name: 'IiifProcessing',
              concurrency: { limit: development ? 3 : 2 }
            })
          }
        }
        if (String(url).includes('backboard.railway.com'))
          polledIds.push(JSON.parse(String(options?.body)).variables.id)
        else if (!String(url).includes('api.cloudflare.com'))
          healthUrls.push(String(url))
        return success(url, options)
      },
      noSleep
    )
    assert.deepEqual(workflowRequests, [
      `PUT ${workflowUrl}`,
      `GET ${workflowUrl}/versions/workflow-version`
    ])
    const envArgs = ['--env', branch === 'develop' ? 'dev' : '']
    const iiif = [
      '--filter',
      '@allmaps/iiif-processing',
      'exec',
      'wrangler',
      'versions'
    ]
    const profile = branch === 'develop' ? '.env.dev' : '.env.production'
    const { THUMBNAILS_ENABLED } = parseEnv(
      readFileSync(new URL('../' + profile, import.meta.url), 'utf8')
    )
    assert.deepEqual(commands.slice(0, -2), [
      [
        ...iiif,
        'upload',
        '--keep-vars',
        '--tag',
        'ci-12345-2',
        '--var',
        'THUMBNAILS_ENABLED:' + THUMBNAILS_ENABLED,
        ...envArgs
      ],
      [...iiif, 'deploy', `${versionId}@100%`, '--yes', ...envArgs],
      ...['@allmaps/api-rest', '@allmaps/api-annotations'].map((workspace) => [
        '--filter',
        workspace,
        'exec',
        'wrangler',
        'deploy',
        '--keep-vars',
        ...envArgs
      ])
    ])
    const [setFlag, upload] = commands.slice(4)
    assert.deepEqual(setFlag.slice(3), [
      'variable',
      'set',
      'THUMBNAILS_ENABLED=' + THUMBNAILS_ENABLED,
      '--skip-deploys',
      '--project',
      environment.RAILWAY_PROJECT_ID,
      '--environment',
      environment.RAILWAY_ENVIRONMENT_ID,
      '--service',
      environment.RAILWAY_SERVICE_ID
    ])
    assert.ok(upload.includes('@railway/cli@5.71.0'))
    assert.ok(upload.includes(`Allmaps ${branch} ${sha}`))
    assert.ok(upload.includes('--project'))
    assert.ok(upload.includes('--environment'))
    assert.ok(upload.includes('--service'))
    assert.deepEqual(polledIds, ['submitted-deployment'])
    assert.equal(healthUrls.length, 3)
    assert.ok(
      healthUrls.every(
        (url) => url.includes('https://dev.') === (branch === 'develop')
      )
    )
  })
}

test('both checked-in environments pass Workflow preflight', async () => {
  for (const branch of ['develop', 'main']) {
    await preflightRelease(
      { ...environment, GITHUB_REF: `refs/heads/${branch}` },
      success
    )
  }
})

test('preflight rejects missing, cross-environment and invalid PROCESS configuration', async () => {
  for (const workflows of [
    [],
    [workflowFixture('iiif-processing', 2)],
    [workflowFixture('iiif-processing-dev', 0)],
    [workflowFixture('iiif-processing-dev', 1.5)]
  ]) {
    await assert.rejects(
      preflight(
        environment,
        async () => assert.fail('must not request'),
        (api) => {
          const config = readFixtureConfig(api)
          config.env.dev.workflows = workflows
          return config
        }
      ),
      /PROCESS Workflow/
    )
  }
})

test('failed Workflow update or unverified limit stops the release before the APIs', async () => {
  for (const failure of ['update', 'limit', 'version']) {
    const commands: string[][] = []
    await assert.rejects(
      deploy(
        environment,
        async (args, env) => {
          commands.push(args)
          if (args.includes('upload'))
            recordUpload(env.WRANGLER_OUTPUT_FILE_PATH)
          return ''
        },
        async (url, options) => {
          if (String(url).includes('/workflows/')) {
            if (failure === 'update') return new Response(null, { status: 403 })
            if (String(url).includes('/versions/'))
              return Response.json({
                success: true,
                result: {
                  id: failure === 'version' ? 'stale' : 'workflow-version',
                  concurrency: { limit: failure === 'limit' ? 10 : 3 }
                }
              })
          }
          return success(url, options)
        },
        noSleep
      ),
      failure === 'update'
        ? /Workflow update returned HTTP 403/
        : /verify concurrency limit/
    )
    assert.equal(commands.length, 2)
  }
})

for (const stage of ['upload', 'deploy']) {
  test(`failed IIIF version ${stage} stops subsequent deployments`, async () => {
    const commands: string[][] = []
    await assert.rejects(
      deploy(
        environment,
        async (args, env) => {
          commands.push(args)
          if (args.includes(stage)) throw new Error('Worker release failed')
          if (args.includes('upload'))
            recordUpload(env.WRANGLER_OUTPUT_FILE_PATH)
          return ''
        },
        success,
        noSleep
      ),
      /Worker release failed/
    )
    assert.equal(commands.length, stage === 'upload' ? 1 : 2)
    assert.ok(
      commands.every((args) => args.includes('@allmaps/iiif-processing'))
    )
  })
}

test('unusable upload output stops the release before deploying', async () => {
  const upload = { type: 'version-upload', version_id: versionId }
  for (const records of [
    [{ type: 'wrangler-session' }],
    [{ ...upload, version_id: null }],
    [{ ...upload, version_id: 'invalid' }],
    [upload, upload]
  ]) {
    const commands: string[][] = []
    await assert.rejects(
      deploy(
        environment,
        async (args, env) => {
          commands.push(args)
          assert.ok(env.WRANGLER_OUTPUT_FILE_PATH)
          writeFileSync(
            env.WRANGLER_OUTPUT_FILE_PATH,
            records.map((record) => JSON.stringify(record)).join('\n')
          )
          return ''
        },
        success,
        noSleep
      ),
      /Expected one uploaded Worker version ID/
    )
    assert.equal(commands.length, 1)
    assert.ok(commands[0].includes('upload'))
  }
})

test('missing release configuration fails before any deploy command', async () => {
  await assert.rejects(
    deploy(
      { ...environment, RAILWAY_TOKEN: '' },
      async () => {
        assert.fail('must not deploy')
      },
      success,
      noSleep
    ),
    /Missing RAILWAY_TOKEN/
  )
})

test('Railway build completion alone does not finish the release', async () => {
  let requests = 0
  const delays: number[] = []
  await waitForRailway(
    environment.RAILWAY_TOKEN,
    'submitted',
    async () =>
      Response.json({
        data: {
          deployment: {
            id: 'submitted',
            status: ++requests === 1 ? 'DEPLOYING' : 'SUCCESS'
          }
        }
      }),
    async (delay) => {
      delays.push(delay)
    }
  )
  assert.equal(requests, 2)
  assert.deepEqual(delays, [15_000])
})

test('Railway failures, GraphQL errors, mismatched IDs and timeouts cannot report success', async () => {
  for (const status of [
    'FAILED',
    'CRASHED',
    'REMOVED',
    'SKIPPED',
    'NEEDS_APPROVAL'
  ]) {
    await assert.rejects(
      waitForRailway(
        environment.RAILWAY_TOKEN,
        'submitted',
        async () =>
          Response.json({ data: { deployment: { id: 'submitted', status } } }),
        noSleep
      ),
      new RegExp(status)
    )
  }
  await assert.rejects(
    waitForRailway(
      environment.RAILWAY_TOKEN,
      'submitted',
      async () =>
        Response.json({
          data: { deployment: { id: 'another', status: 'SUCCESS' } }
        }),
      noSleep
    ),
    /submitted deployment/
  )
  await assert.rejects(
    waitForRailway(
      environment.RAILWAY_TOKEN,
      'submitted',
      async () => Response.json({ errors: [{ message: 'denied' }] }),
      noSleep
    ),
    /could not verify/
  )
  await assert.rejects(
    waitForRailway(
      environment.RAILWAY_TOKEN,
      'submitted',
      async () =>
        Response.json({
          data: { deployment: { id: 'submitted', status: 'BUILDING' } }
        }),
      noSleep,
      2
    ),
    /Timed out/
  )
})

test('health checks retry transient errors and reject successful HTML/error responses', async () => {
  let requests = 0
  await checkHealth(
    ['https://api.invalid/'],
    async () =>
      ++requests === 1
        ? new Response('', { status: 503 })
        : Response.json({ version: 'test' }),
    noSleep
  )
  assert.equal(requests, 2)
  await assert.rejects(
    checkHealth(
      ['https://api.invalid/'],
      async () => Response.json({ error: 'unavailable' }),
      noSleep
    ),
    /health check failed/
  )
})

test('release configuration normalizes values for HTTP requests and deployment commands', async () => {
  const padded = Object.fromEntries(
    Object.entries(environment).map(([name, value]) => [name, ` ${value} `])
  )
  const request: typeof fetch = async (url, options) => {
    if (String(url).includes('api.cloudflare.com')) {
      assert.ok(String(url).includes('/accounts/test-account/'))
      assert.equal(
        (options?.headers as Record<string, string>).Authorization,
        'Bearer test-cloudflare-token'
      )
    }
    if (String(url).includes('backboard.railway.com')) {
      const { variables } = JSON.parse(String(options?.body))
      if (variables.environmentId) {
        assert.equal(variables.environmentId, 'test-environment')
        assert.equal(variables.serviceId, 'test-service')
      }
    }
    return success(url, options)
  }
  await preflight(padded, request)
  await deploy(
    { ...padded, GITHUB_TOKEN: undefined },
    async (args, commandEnvironment) => {
      if (args.includes('upload'))
        recordUpload(commandEnvironment.WRANGLER_OUTPUT_FILE_PATH)
      assert.equal(commandEnvironment.DATABASE_URL, undefined)
      if (args.includes('up') || args.includes('variable')) {
        assert.equal(
          commandEnvironment.RAILWAY_TOKEN,
          environment.RAILWAY_TOKEN
        )
        assert.equal(args[args.indexOf('--project') + 1], 'test-project')
        assert.equal(
          args[args.indexOf('--environment') + 1],
          'test-environment'
        )
        assert.equal(args[args.indexOf('--service') + 1], 'test-service')
        return JSON.stringify({ deploymentId: 'submitted' })
      }
      assert.equal(commandEnvironment.CLOUDFLARE_ACCOUNT_ID, 'test-account')
      assert.equal(
        commandEnvironment.CLOUDFLARE_API_TOKEN,
        'test-cloudflare-token'
      )
      return ''
    },
    request,
    noSleep
  )
})

test('preflight verifies the selected Hyperdrive once before other infrastructure checks', async () => {
  for (const branch of ['develop', 'main']) {
    const urls: string[] = []
    await preflight(
      { ...environment, GITHUB_REF: `refs/heads/${branch}` },
      async (input, options) => {
        urls.push(String(input))
        return success(input, options)
      }
    )
    const checks = urls.filter((url) => url.includes('/hyperdrive/configs/'))
    assert.equal(checks.length, 1, 'Both APIs share the same configuration')
    assert.ok(
      checks[0].endsWith(
        branch === 'develop' ? developmentHyperdriveId : productionHyperdriveId
      )
    )
    assert.equal(urls[0], checks[0])
    assert.ok(urls.at(-1)?.endsWith(`/git/ref/heads/${branch}`))
  }
})

test('placeholder IDs and wrong Worker names fail before network or deployments', async () => {
  for (const config of [
    () => ({
      name: 'rest',
      hyperdrive: [{ binding: 'HYPERDRIVE', id: '0'.repeat(32) }]
    }),
    () => ({
      env: {
        dev: {
          name: 'rest',
          hyperdrive: [{ binding: 'HYPERDRIVE', id: developmentHyperdriveId }]
        }
      }
    })
  ]) {
    const noRequest: typeof fetch = async () =>
      assert.fail('must not make requests')
    await assert.rejects(
      preflight(environment, noRequest, config),
      /HYPERDRIVE ID|Worker name/
    )
    await assert.rejects(
      deploy(
        environment,
        async () => assert.fail('must not deploy'),
        noRequest,
        noSleep,
        config
      ),
      /HYPERDRIVE ID|Worker name/
    )
  }
  // Production placeholders must fail even when development is fully configured.
  await assert.rejects(
    preflightRelease(
      { ...environment, GITHUB_REF: 'refs/heads/main' },
      async () => assert.fail('must not request'),
      (api) => ({
        ...readFixtureConfig(api),
        hyperdrive: [{ binding: 'HYPERDRIVE', id: '0'.repeat(32) }]
      })
    ),
    /HYPERDRIVE ID/
  )
})

test('SQL caching or origin drift blocks both preflight and direct deploy', async () => {
  for (const change of [
    { caching: { disabled: false } },
    {
      origin: {
        scheme: 'postgres',
        host: 'wrong-database.invalid',
        port: 5432,
        database: 'test'
      }
    }
  ]) {
    const request: typeof fetch = async (input, options) => {
      assert.ok(
        String(input).includes('/hyperdrive/configs/'),
        'Fail before any other infrastructure operation'
      )
      const data = await (await success(input, options)).json()
      return Response.json({ ...data, result: { ...data.result, ...change } })
    }
    await assert.rejects(
      preflight(environment, request),
      /caching must be disabled|origin does not match/
    )
    await assert.rejects(
      deploy(
        environment,
        async () => assert.fail('must not deploy'),
        request,
        noSleep
      ),
      /caching must be disabled|origin does not match/
    )
  }
})

test('deploy requires the migration database for its second verification without passing it as a Worker variable', async () => {
  await assert.rejects(
    deploy(
      { ...environment, DATABASE_URL: undefined },
      async () => assert.fail('must not deploy'),
      success,
      noSleep
    ),
    /Missing DATABASE_URL/
  )
})
