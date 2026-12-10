import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { RunnerConfiguration } from '@allmaps/tools-apis'
import { cp } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { apiEnvironment } from '../../../../tools/apis/src/config.ts'
import { migrationsDirectory } from '@allmaps/db/migrations'
import { createTestEnvironment } from './environment.ts'
import {
  testDirectory,
  allowTestPort,
  assertRunnerConfiguration
} from './isolation.ts'

// Process management belongs to the native Node tests, not the development tool.
export function startRunner(
  configuration: RunnerConfiguration,
  ports: number[]
) {
  const child = spawn(
    process.execPath,
    [
      '--import',
      fileURLToPath(new URL('./runner-setup.ts', import.meta.url)),
      fileURLToPath(new URL('./runner-entrypoint.ts', import.meta.url))
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        NODE_COMPILE_CACHE: join(testDirectory(), 'node-compile-cache'),
        NODE_ENV: 'test',
        ALLMAPS_API_TEST_ROOT: testDirectory(),
        ALLMAPS_API_TEST_PORTS: JSON.stringify(ports),
        ALLMAPS_API_TEST_CONFIGURATION: JSON.stringify(configuration)
      }
    }
  )
  const ready = Promise.withResolvers<boolean>()
  const initializing = Promise.withResolvers<boolean>()
  const exited = Promise.withResolvers<number | null>()
  let output = ''
  child.stdout.on('data', (data) => {
    output += data.toString()
    if (output.includes('Opening pglite database...'))
      initializing.resolve(true)
    if (output.includes('pglite ready')) ready.resolve(true)
  })
  child.stderr.on('data', (data) => {
    output += data.toString()
  })
  child.on('error', (error) => {
    output += error.message
  })
  child.on('close', (code) => {
    ready.resolve(false)
    initializing.resolve(false)
    exited.resolve(code)
  })
  return {
    ready: ready.promise,
    initializing: initializing.promise,
    exited: exited.promise,
    get output() {
      return output
    },
    async stop(signal: NodeJS.Signals = 'SIGTERM') {
      if (child.exitCode === null && child.signalCode === null)
        child.kill(signal)
      return exited.promise
    }
  }
}

export async function unusedPort() {
  const server = createServer()
  server.listen(0, 'localhost')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test port')
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return address.port
}

export async function nodeConfiguration(): Promise<RunnerConfiguration> {
  const directory = testDirectory()
  const env = createTestEnvironment()
  for (const name of ['REST', 'ANNOTATIONS', 'LIVE'])
    env[`PUBLIC_${name}_BASE_URL`] = `http://localhost:${await unusedPort()}`
  await cp(migrationsDirectory, join(directory, 'migrations'), {
    recursive: true
  })
  return {
    database: 'pglite',
    dataDir: join(directory, 'database'),
    environment: apiEnvironment(env, 'pglite', directory),
    migrationsDirectory: join(directory, 'migrations'),
    fixturePort: await unusedPort(),
    reuseFixtureServer: false
  }
}

export function startTestRunner(configuration: RunnerConfiguration) {
  const ports = [
    ...['REST', 'ANNOTATIONS', 'LIVE'].map((name) =>
      Number(
        new URL(configuration.environment[`PUBLIC_${name}_BASE_URL`]!).port
      )
    ),
    configuration.fixturePort!
  ]
  if (configuration.socketPort !== undefined)
    ports.push(configuration.socketPort)
  for (const port of ports) allowTestPort(port)
  assertRunnerConfiguration(configuration)
  return startRunner(configuration, ports)
}
