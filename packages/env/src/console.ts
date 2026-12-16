import { z } from 'zod'

import {
  appEnvSchema,
  appPublicEnvSchema,
  impersonationOriginSchema
} from './fragments.js'
import { parseEnvSchema } from './shared.js'

const consoleSettings = {
  PUBLIC_IMPERSONATION_ORIGIN: impersonationOriginSchema
}
export const consoleEnvSchema = appEnvSchema.extend(consoleSettings)
export const consolePublicEnvSchema = appPublicEnvSchema.extend(consoleSettings)

export type ConsoleEnv = z.infer<typeof consoleEnvSchema>
export type ConsolePublicEnv = z.infer<typeof consolePublicEnvSchema>

export function parseConsoleEnv(value: unknown): ConsoleEnv {
  return parseEnvSchema(consoleEnvSchema, value, 'console env vars')
}

export function parseConsolePublicEnv(value: unknown): ConsolePublicEnv {
  return parseEnvSchema(
    consolePublicEnvSchema,
    value,
    'console public env vars'
  )
}
