import { z } from 'zod'

import { apiEnvSchema, liveImportEnvSchema } from './fragments.js'
import { envBoolean, parseEnvSchema } from './shared.js'

export const liveEnvSchema = apiEnvSchema.and(
  liveImportEnvSchema.extend({
    THUMBNAILS_ENABLED: envBoolean.optional().default(false)
  })
)

export type LiveEnv = z.infer<typeof liveEnvSchema>

export function parseLiveEnv(value: unknown): LiveEnv {
  return parseEnvSchema(liveEnvSchema, value, 'live env vars')
}
