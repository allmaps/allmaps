import { z } from 'zod'

import { apiEnvSchema, authEnvSchema } from './fragments.js'
import { parseEnvSchema } from './shared.js'

export const liveEnvSchema = apiEnvSchema
  .extend({
    // Shared with the REST API, which calls Live's POST and PATCH /maps.
    // Without it, those routes are refused.
    // Empty means unset (Compose passes unset variables as '')
    LIVE_INTERNAL_TOKEN: z.union([z.literal(''), z.string().min(16)]).optional()
  })
  .and(authEnvSchema)

export type LiveEnv = z.infer<typeof liveEnvSchema>

export function parseLiveEnv(value: unknown): LiveEnv {
  return parseEnvSchema(liveEnvSchema, value, 'live env vars')
}
