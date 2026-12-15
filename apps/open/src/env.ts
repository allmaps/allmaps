import { defineEnvVars } from '@sveltejs/kit/env'

export const variables = defineEnvVars({
  PUBLIC_ANNOTATIONS_BASE_URL: { public: true },
  PUBLIC_DOCS_BASE_URL: { public: true },
  PUBLIC_EDITOR_BASE_URL: { public: true },
  PUBLIC_REST_BASE_URL: { public: true },
  PUBLIC_STATS_WEBSITE_ID: { public: true, schema: (value) => value },
  PUBLIC_VIEWER_BASE_URL: { public: true }
})
