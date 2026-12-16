#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

import { parseDataExportEnv } from '@allmaps/env/data-export'

import { exportData } from './export.ts'

async function main() {
  const command = process.argv[2]
  const profile = process.argv[3]
  const env = parseDataExportEnv(loadEnvProfile(profile))

  if (command !== 'export' && command !== 'run') {
    throw new Error(
      `Unknown command: ${command ?? ''}. Expected: export or run`
    )
  }

  await exportData(env)
  if (command === 'run') {
    const options = {
      cwd: join(import.meta.dirname, '..'),
      env: {
        ...process.env,
        DATA_EXPORT_MODE: env.DATA_EXPORT_MODE,
        DATA_EXPORT_OUTPUT_DIR: env.DATA_EXPORT_OUTPUT_DIR,
        DATA_EXPORT_R2_DESTINATION: env.DATA_EXPORT_R2_DESTINATION
      },
      stdio: 'inherit' as const
    }
    execFileSync('./scripts/pmtiles.sh', options)
    execFileSync('./scripts/upload.sh', options)
  }
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})

function loadEnvProfile(profile?: string) {
  if (!profile) {
    return withoutEmptyValues(process.env)
  }

  if (!isValidProfile(profile)) {
    throw new Error(`Invalid env profile: ${profile}`)
  }

  const env = withoutEmptyValues(process.env)

  for (const envPath of getEnvPaths(profile)) {
    if (existsSync(envPath)) {
      Object.assign(
        env,
        withoutEmptyValues(parseEnv(readFileSync(envPath, 'utf8')))
      )
    }
  }

  return env
}

function withoutEmptyValues(env: NodeJS.ProcessEnv) {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([, value]) => value !== undefined && value !== ''
    )
  )
}

function isValidProfile(profile: string) {
  return ['dev', 'localhost', 'production'].includes(profile)
}

function getEnvPaths(profile: string) {
  const root = join(import.meta.dirname, '..', '..', '..')

  return [join(root, `.env.${profile}`), join(root, `.env.${profile}.local`)]
}
