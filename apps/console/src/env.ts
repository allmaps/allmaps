import { defineEnvVars } from '@sveltejs/kit/env'
import { publicVariables } from '../../public-env.js'

export const variables = defineEnvVars(publicVariables)
