import { envBoolean } from '../shared.js'
import { baseEnvSchema } from './base.js'
import { databaseEnvSchema } from './database.js'
import { urlsEnvSchema } from './urls.js'

export const apiEnvSchema = baseEnvSchema
  .merge(databaseEnvSchema)
  .merge(urlsEnvSchema)
  .extend({ THUMBNAILS_ENABLED: envBoolean.optional().default(false) })
