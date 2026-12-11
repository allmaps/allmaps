import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv, promisify } from 'node:util'
import { setTimeout } from 'node:timers/promises'
import { minimatch } from 'minimatch'
import { parse } from 'yaml'
import {
  hyperdriveTarget,
  readWorkerConfiguration,
  verifyHyperdriveTargets
} from './hyperdrive-config.ts'

const railwayCli = ['--reporter=silent', 'dlx', '@railway/cli@5.71.0']
const railwayApi = 'https://backboard.railway.com/graphql/v2'
type Environment = Record<string, string | undefined>
type Command = (args: string[], environment: Environment) => Promise<string>
type Request = typeof fetch
type WorkerConfigReader = (
  api: 'rest' | 'annotations' | 'iiif-processing'
) => ReturnType<typeof readWorkerConfiguration>
const readConfig: WorkerConfigReader = (api) =>
  readWorkerConfiguration(
    new URL(
      `../${api === 'iiif-processing' ? 'workers' : 'apis'}/${api}/wrangler.jsonc`,
      import.meta.url
    )
  )

function required(environment: Environment, name: string) {
  const value = environment[name]?.trim()
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

export function releaseTarget(environment: Environment) {
  const branch = required(environment, 'GITHUB_REF')
  if (!['refs/heads/develop', 'refs/heads/main'].includes(branch))
    throw new Error('API releases only support develop and main')
  if (
    !['push', 'workflow_dispatch'].includes(
      required(environment, 'GITHUB_EVENT_NAME')
    )
  )
    throw new Error('API releases require a push or workflow_dispatch event')
  const sha = required(environment, 'GITHUB_SHA')
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Invalid GITHUB_SHA')
  const development = branch === 'refs/heads/develop'
  return {
    branch: development ? 'develop' : 'main',
    sha,
    workers: development
      ? ['rest-develop', 'annotations-develop', 'iiif-processing-develop']
      : ['rest', 'annotations', 'iiif-processing'],
    wranglerArguments: ['--env', development ? 'dev' : ''],
    healthUrls: [
      `https://${development ? 'dev.' : ''}api.allmaps.org/`,
      `https://${development ? 'dev.' : ''}annotations.allmaps.org/`,
      `https://${development ? 'dev.' : ''}live.allmaps.org/`
    ]
  }
}

function processingWorkflow(
  config: ReturnType<WorkerConfigReader>,
  development: boolean
) {
  const selected = development ? config.env?.dev : config
  const workflows = selected?.workflows?.filter(
    (workflow) => workflow.binding === 'PROCESS'
  )
  const workflow = workflows?.[0]
  const limit = workflow?.concurrency?.limit
  if (
    !selected?.name ||
    workflows?.length !== 1 ||
    !workflow ||
    workflow.name !==
      (development ? 'iiif-processing-dev' : 'iiif-processing') ||
    workflow.script_name ||
    !workflow.class_name ||
    !limit ||
    !Number.isSafeInteger(limit) ||
    limit < 1
  ) {
    throw new Error(
      'Configure the local PROCESS Workflow and a positive concurrency limit for the release environment.'
    )
  }
  return { workflow, limit, scriptName: selected.name }
}

function releaseConfiguration(
  environment: Environment,
  configuration: WorkerConfigReader
) {
  const target = releaseTarget(environment)
  const profile = target.branch === 'develop' ? '.env.dev' : '.env.production'
  const { THUMBNAILS_ENABLED: thumbnailsEnabled } = parseEnv(
    readFileSync(new URL('../' + profile, import.meta.url), 'utf8')
  )
  if (thumbnailsEnabled !== 'true' && thumbnailsEnabled !== 'false')
    throw new Error('Set THUMBNAILS_ENABLED to true or false in ' + profile)

  const processing = configuration('iiif-processing')
  const workers = [
    configuration('rest'),
    configuration('annotations'),
    processing
  ].map((config, index) => {
    const worker = hyperdriveTarget(
      config,
      target.branch === 'develop' ? 'dev' : undefined
    )
    if (worker.workerName !== target.workers[index]) {
      throw new Error(
        'Configured Worker name does not match the release environment.'
      )
    }
    return worker
  })
  return {
    target,
    workers,
    ...processingWorkflow(processing, target.branch === 'develop'),
    thumbnailsEnabled,
    databaseUrl: required(environment, 'DATABASE_URL'),
    cloudflareAccountId: required(environment, 'CLOUDFLARE_ACCOUNT_ID'),
    cloudflareApiToken: required(environment, 'CLOUDFLARE_API_TOKEN'),
    railwayProjectId: required(environment, 'RAILWAY_PROJECT_ID'),
    railwayEnvironmentId: required(environment, 'RAILWAY_ENVIRONMENT_ID'),
    railwayServiceId: required(environment, 'RAILWAY_SERVICE_ID'),
    railwayToken: required(environment, 'RAILWAY_TOKEN')
  }
}

async function jsonResponse(response: Response, service: string) {
  if (!response.ok)
    throw new Error(`${service} returned HTTP ${response.status}`)
  return response.json()
}

async function railwayQuery(
  railwayToken: string,
  query: string,
  variables: Record<string, string>,
  request: Request
) {
  const result = await jsonResponse(
    await request(railwayApi, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Project-Access-Token': railwayToken
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(30_000)
    }),
    'Railway'
  )
  if (result.errors?.length || !result.data)
    throw new Error(
      'Railway could not verify the release; inspect its dashboard'
    )
  return result.data
}

export async function preflight(
  environment: Environment,
  request: Request = fetch,
  workerConfig: WorkerConfigReader = readConfig
) {
  const configuration = releaseConfiguration(environment, workerConfig)
  const { target } = configuration
  const githubToken = required(environment, 'GITHUB_TOKEN')
  const repository = required(environment, 'GITHUB_REPOSITORY')
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository))
    throw new Error('Invalid GITHUB_REPOSITORY')

  await verifyHyperdriveTargets(
    configuration.workers,
    {
      accountId: configuration.cloudflareAccountId,
      token: configuration.cloudflareApiToken,
      databaseUrl: configuration.databaseUrl
    },
    request
  )

  const token = await railwayQuery(
    configuration.railwayToken,
    `query ($environmentId: String!, $serviceId: String!) {
      projectToken { projectId environmentId }
      serviceInstance(environmentId: $environmentId, serviceId: $serviceId) { id }
    }`,
    {
      environmentId: configuration.railwayEnvironmentId,
      serviceId: configuration.railwayServiceId
    },
    request
  )
  if (
    token.projectToken?.projectId !== configuration.railwayProjectId ||
    token.projectToken?.environmentId !== configuration.railwayEnvironmentId
  )
    throw new Error(
      'Railway token does not match the configured project and environment'
    )
  if (!token.serviceInstance?.id)
    throw new Error(
      'Railway service does not exist in the configured environment'
    )

  for (const worker of target.workers) {
    const settings = await jsonResponse(
      await request(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(configuration.cloudflareAccountId)}/workers/scripts/${worker}/settings`,
        {
          headers: {
            Authorization: `Bearer ${configuration.cloudflareApiToken}`
          },
          signal: AbortSignal.timeout(30_000)
        }
      ),
      'Cloudflare'
    )
    if (!settings.success || !settings.result) {
      throw new Error(`Worker ${worker} must exist before release`)
    }
    // Its currently deployed bindings may still use the old driver. The checked-in
    // Hyperdrive bindings verified above are what Wrangler will deploy.
  }

  // Check last, immediately before migration, after waiting for the release lock.
  async function github(path: string) {
    return jsonResponse(
      await request(`https://api.github.com/repos/${repository}/${path}`, {
        headers: {
          Authorization: `Bearer ${githubToken}`,
          Accept: 'application/vnd.github+json'
        },
        signal: AbortSignal.timeout(30_000)
      }),
      'GitHub'
    )
  }
  const head = await github(`git/ref/heads/${target.branch}`)
  const headSha = head.object?.sha
  if (headSha === target.sha) return
  if (typeof headSha !== 'string' || !/^[a-f0-9]{40}$/.test(headSha))
    throw new Error('GitHub returned an invalid branch head')

  const comparison = await github(
    `compare/${target.sha}...${headSha}?per_page=1`
  )
  // GitHub returns at most 300 files on the first comparison page.
  if (
    comparison.status !== 'ahead' ||
    comparison.merge_base_commit?.sha !== target.sha ||
    !Array.isArray(comparison.files) ||
    comparison.files.length >= 300
  )
    throw new Error(
      'This release is stale or the comparison is incomplete. Run the workflow for the current branch head.'
    )

  const workflow = parse(
    readFileSync(
      new URL('../.github/workflows/api-release.yml', import.meta.url),
      'utf8'
    )
  )
  const paths: string[] = workflow.on.push.paths
  if (
    !Array.isArray(paths) ||
    !paths.length ||
    !paths.every(
      (pattern) =>
        typeof pattern === 'string' &&
        pattern.length &&
        !pattern.startsWith('!')
    )
  )
    throw new Error(
      'Expected a list of included API release paths in the workflow'
    )

  for (const file of comparison.files) {
    const filenames =
      file.status === 'renamed'
        ? [file.filename, file.previous_filename]
        : [file.filename]
    for (const filename of filenames) {
      if (typeof filename !== 'string' || !filename)
        throw new Error('GitHub returned an incomplete file comparison')
      if (paths.some((pattern) => minimatch(filename, pattern, { dot: true })))
        throw new Error(
          `This release is stale. API release input changed: ${filename}`
        )
    }
  }
}

export async function waitForRailway(
  railwayToken: string,
  deploymentId: string,
  request: Request = fetch,
  sleep: (milliseconds: number) => Promise<unknown> = setTimeout,
  attempts = 80
) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const { deployment } = await railwayQuery(
      railwayToken,
      'query ($id: String!) { deployment(id: $id) { id status } }',
      { id: deploymentId },
      request
    )
    if (!deployment || deployment.id !== deploymentId)
      throw new Error('Railway did not return the submitted deployment')
    if (deployment.status === 'SUCCESS') return
    if (
      !['INITIALIZING', 'QUEUED', 'WAITING', 'BUILDING', 'DEPLOYING'].includes(
        deployment.status
      )
    )
      throw new Error(
        `Railway deployment ${deploymentId}: ${deployment.status}`
      )
    await sleep(15_000)
  }
  throw new Error(`Timed out waiting for Railway deployment ${deploymentId}`)
}

export async function checkHealth(
  urls: string[],
  request: Request = fetch,
  sleep: (milliseconds: number) => Promise<unknown> = setTimeout
) {
  for (const url of urls) {
    let healthy = false
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const response = await request(url, {
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
          headers: { 'Cache-Control': 'no-cache' }
        })
        const body = response.ok ? await response.json() : undefined
        healthy = typeof body?.version === 'string'
      } catch {
        healthy = false
      }
      if (healthy) break
      await sleep(5_000)
    }
    if (!healthy) throw new Error(`API health check failed: ${url}`)
  }
}

export async function runCommand(args: string[], environment: Environment) {
  const childEnvironment = { ...process.env, ...environment }
  // Only in-process Hyperdrive verification needs the migration credentials.
  delete childEnvironment.DATABASE_URL
  const { stdout } = await promisify(execFile)('pnpm', args, {
    cwd: new URL('../', import.meta.url),
    env: childEnvironment,
    maxBuffer: 16 * 1024 * 1024,
    timeout: 20 * 60 * 1000
  })
  return stdout
}

function uploadedVersionId(outputFile: string): string {
  const uploads = readFileSync(outputFile, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((record) => record?.type === 'version-upload')
  const id = uploads[0]?.version_id
  if (
    uploads.length !== 1 ||
    typeof id !== 'string' ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
  ) {
    throw new Error('Expected one uploaded Worker version ID from Wrangler')
  }
  return id
}

// Worker version deployments leave Workflow settings untouched. Update only
// the owned Workflow so routine releases need no Queue management permissions.
async function syncProcessingWorkflow(
  configuration: ReturnType<typeof releaseConfiguration>,
  request: Request
) {
  const { workflow, limit, cloudflareAccountId, cloudflareApiToken } =
    configuration
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cloudflareAccountId)}/workflows/${workflow.name}`
  const headers = { Authorization: `Bearer ${cloudflareApiToken}` }
  const update = await jsonResponse(
    await request(url, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        script_name: configuration.scriptName,
        class_name: workflow.class_name,
        concurrency: { limit },
        limits: workflow.limits,
        default_retention: workflow.default_retention,
        jurisdiction: workflow.jurisdiction,
        schedules: workflow.schedules
          ? [workflow.schedules].flat().map((cron) => ({ cron }))
          : undefined
      }),
      signal: AbortSignal.timeout(30_000)
    }),
    'Cloudflare Workflow update'
  )
  const versionId = update.result?.version_id
  if (!update.success || typeof versionId !== 'string' || !versionId) {
    throw new Error(`Could not update Workflow ${workflow.name}`)
  }
  const version = await jsonResponse(
    await request(`${url}/versions/${encodeURIComponent(versionId)}`, {
      headers,
      signal: AbortSignal.timeout(30_000)
    }),
    'Cloudflare Workflow verification'
  )
  if (
    !version.success ||
    version.result?.id !== versionId ||
    version.result?.concurrency?.limit !== limit
  ) {
    throw new Error(
      `Could not verify concurrency limit ${limit} for Workflow ${workflow.name}`
    )
  }
  console.log(`Verified Workflow ${workflow.name} concurrency limit ${limit}`)
}

export async function deploy(
  environment: Environment,
  command: Command = runCommand,
  request: Request = fetch,
  sleep: (milliseconds: number) => Promise<unknown> = setTimeout,
  workerConfig: WorkerConfigReader = readConfig
) {
  const configuration = releaseConfiguration(environment, workerConfig)
  const { target } = configuration
  // Recheck immediately before any deployment, including direct CLI invocation.
  await verifyHyperdriveTargets(
    configuration.workers,
    {
      accountId: configuration.cloudflareAccountId,
      token: configuration.cloudflareApiToken,
      databaseUrl: configuration.databaseUrl
    },
    request
  )
  const deployWorker = async (
    workspace: string,
    args: string[],
    extraEnvironment: Environment = {}
  ) => {
    console.log(
      await command(
        [
          '--filter',
          workspace,
          'exec',
          'wrangler',
          ...args,
          ...target.wranglerArguments
        ],
        {
          CLOUDFLARE_ACCOUNT_ID: configuration.cloudflareAccountId,
          CLOUDFLARE_API_TOKEN: configuration.cloudflareApiToken,
          ...extraEnvironment
        }
      )
    )
  }
  const runId = required(environment, 'GITHUB_RUN_ID')
  const attempt = required(environment, 'GITHUB_RUN_ATTEMPT')
  const tag = `ci-${runId}-${attempt}`
  const directory = mkdtempSync(join(tmpdir(), 'allmaps-worker-upload-'))
  let versionId: string
  try {
    const outputFile = join(directory, 'wrangler.jsonl')
    await deployWorker(
      '@allmaps/iiif-processing',
      [
        'versions',
        'upload',
        '--keep-vars',
        '--tag',
        tag,
        '--var',
        'THUMBNAILS_ENABLED:' + configuration.thumbnailsEnabled
      ],
      { WRANGLER_OUTPUT_FILE_PATH: outputFile }
    )
    versionId = uploadedVersionId(outputFile)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
  await deployWorker('@allmaps/iiif-processing', [
    'versions',
    'deploy',
    `${versionId}@100%`,
    '--yes'
  ])
  await syncProcessingWorkflow(configuration, request)
  for (const workspace of ['@allmaps/api-rest', '@allmaps/api-annotations']) {
    await deployWorker(workspace, ['deploy', '--keep-vars'])
  }
  const railwayTarget = [
    '--project',
    configuration.railwayProjectId,
    '--environment',
    configuration.railwayEnvironmentId,
    '--service',
    configuration.railwayServiceId
  ]
  const railwayEnvironment = { RAILWAY_TOKEN: configuration.railwayToken }
  // Apply the shared setting with the checkout below in a single deployment.
  await command(
    [
      ...railwayCli,
      'variable',
      'set',
      'THUMBNAILS_ENABLED=' + configuration.thumbnailsEnabled,
      '--skip-deploys',
      ...railwayTarget
    ],
    railwayEnvironment
  )
  // Upload this checkout, never "deploy latest commit" from a moving Git branch.
  const output = await command(
    [
      ...railwayCli,
      'up',
      '--detach',
      '--json',
      ...railwayTarget,
      '--message',
      `Allmaps ${target.branch} ${target.sha}`
    ],
    railwayEnvironment
  )
  const { deploymentId } = JSON.parse(output)
  if (typeof deploymentId !== 'string' || !deploymentId)
    throw new Error('Railway upload did not return a deployment ID')
  console.log(`Waiting for Railway deployment ${deploymentId}`)
  await waitForRailway(configuration.railwayToken, deploymentId, request, sleep)
  await checkHealth(target.healthUrls, request, sleep)
}

if (import.meta.main) {
  const action = process.argv[2]
  if (action === 'preflight') await preflight(process.env)
  else if (action === 'deploy') await deploy(process.env)
  else throw new Error('Usage: node scripts/api-release.ts preflight|deploy')
}
