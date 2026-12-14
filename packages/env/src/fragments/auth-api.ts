import { z } from 'zod'

import { apiEnvSchema } from './api.js'
import { authEnvSchema } from './auth.js'

export const authApiEnvSchema = apiEnvSchema
  // Workers receive their connection through a Hyperdrive binding.
  .partial({ DATABASE_URL: true })
  .extend({
    PUBLIC_THUMBNAILS_BASE_URL: z.string().url(),
    PUBLIC_SCHEMAS_BASE_URL: z
      .string()
      .url()
      .default('https://schemas.allmaps.org'),
    PUBLIC_DOCS_BASE_URL: z.string().url().default('https://docs.allmaps.org'),
    PUBLIC_HOMEPAGE_BASE_URL: z.string().url().default('https://allmaps.org')
  })
  .and(authEnvSchema)
