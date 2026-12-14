import { z } from 'zod'

import { authEnvSchema, databaseEnvSchema } from './fragments.js'
import { parseEnvSchema } from './shared.js'

export const betterAuthEnvSchema = databaseEnvSchema.and(authEnvSchema)

export type BetterAuthEnv = z.infer<typeof betterAuthEnvSchema>

export function parseBetterAuthEnv(value: unknown): BetterAuthEnv {
  return parseEnvSchema(betterAuthEnvSchema, value, 'better-auth env vars')
}

// A production or preview deployment must stay disabled even if it inherits
// the development setting. The configured origin is matched exactly at runtime.
export function impersonationConsoleOrigin(apiUrl: string, origin?: string) {
  if (!origin) return null
  const api = new URL(apiUrl)
  const consoleUrl = new URL(origin)
  if (api.hostname === 'localhost' && consoleUrl.hostname === 'localhost')
    return origin

  const isDevelopment = (url: URL) =>
    url.protocol === 'https:' && url.hostname.startsWith('dev.')
  return isDevelopment(api) && isDevelopment(consoleUrl) ? origin : null
}
