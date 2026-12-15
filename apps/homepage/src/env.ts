import { defineEnvVars } from '@sveltejs/kit/env'

export const variables = defineEnvVars({
  PUBLIC_ANNOTATIONS_BASE_URL: { public: true, static: true },
  PUBLIC_ARCADE_BASE_URL: { public: true, static: true },
  PUBLIC_DATA_FILES_BASE_URL: { public: true, static: true },
  PUBLIC_DOCS_BASE_URL: { public: true, static: true },
  PUBLIC_EDITOR_BASE_URL: { public: true, static: true },
  PUBLIC_EXPLORE_BASE_URL: { public: true, static: true },
  PUBLIC_HERE_BASE_URL: { public: true, static: true },
  PUBLIC_HOMEPAGE_BASE_URL: { public: true, static: true },
  PUBLIC_LATEST_BASE_URL: { public: true, static: true },
  PUBLIC_REST_BASE_URL: { public: true, static: true },
  PUBLIC_VIEWER_BASE_URL: { public: true, static: true }
})
