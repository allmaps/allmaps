import { z } from 'zod'

import { authEnvSchema, databaseEnvSchema } from './fragments.js'
import { parseEnvSchema } from './shared.js'

export const betterAuthEnvSchema = databaseEnvSchema.and(authEnvSchema)

export type BetterAuthEnv = z.infer<typeof betterAuthEnvSchema>

export function parseBetterAuthEnv(value: unknown): BetterAuthEnv {
  return parseEnvSchema(betterAuthEnvSchema, value, 'better-auth env vars')
}

// Pair each test Console with its own API. Production and previews have no match.
export function impersonationConsoleOrigin(apiUrl: string) {
  switch (apiUrl) {
    case 'http://localhost:5499':
      return 'http://localhost:5519'
    case 'https://dev.api.allmaps.org':
      return 'https://dev.console.allmaps.org'
    default:
      return null
  }
}
