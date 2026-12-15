import { defineEnvVars } from '@sveltejs/kit/env'

export const variables = defineEnvVars({
  PUBLIC_GEOCODE_EARTH_KEY: { public: true, static: true }
})
