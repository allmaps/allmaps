import { z } from 'zod'

import { authApiEnvSchema } from './fragments.js'
import { parseEnvSchema } from './shared.js'

export const restEnvSchema = authApiEnvSchema.and(
  z.object({
    // Sent to Live's POST and PATCH /maps, which refuse requests without it
    // Empty means unset (Compose passes unset variables as '')
    LIVE_INTERNAL_TOKEN: z.union([z.literal(''), z.string().min(16)]).optional()
  })
)

export type RestEnv = z.infer<typeof restEnvSchema>

export function parseRestEnv(value: unknown): RestEnv {
  return parseEnvSchema(restEnvSchema, value, 'rest env vars')
}
