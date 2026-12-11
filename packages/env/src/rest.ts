import { z } from 'zod'

import { authApiEnvSchema, liveImportEnvSchema } from './fragments.js'
import { parseEnvSchema } from './shared.js'

export const restEnvSchema = authApiEnvSchema.and(liveImportEnvSchema).and(
  z.object({
    EMAIL_OTP_ENABLED: z.enum(['true', 'false']).optional(),
    EMAIL_OTP_ADMIN_ONLY: z.enum(['true', 'false']).optional(),
    EMAIL_OTP_BANNER_TEXT: z
      .string()
      .trim()
      .regex(/^[^\r\n]*$/)
      .optional()
  })
)

export type RestEnv = z.infer<typeof restEnvSchema>

export function parseRestEnv(value: unknown): RestEnv {
  return parseEnvSchema(restEnvSchema, value, 'rest env vars')
}
