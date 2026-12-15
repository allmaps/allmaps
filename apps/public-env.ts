const optional = (value: string | undefined) => value

export const publicVariables = {
  PUBLIC_TILE_SERVER_BASE_URL: { public: true },
  PUBLIC_TILE_VIEWER_BASE_URL: { public: true },
  PUBLIC_PREVIEW_BASE_URL: { public: true },
  PUBLIC_VIEWER_BASE_URL: { public: true },
  PUBLIC_EDITOR_BASE_URL: { public: true },
  PUBLIC_ANNOTATIONS_BASE_URL: { public: true },
  PUBLIC_LIVE_BASE_URL: { public: true },
  PUBLIC_REST_BASE_URL: { public: true },
  PUBLIC_STATS_WEBSITE_ID: { public: true, schema: optional },
  PUBLIC_GEOCODE_EARTH_KEY: { public: true, schema: optional },
  PUBLIC_BANNER_ENABLED: { public: true, schema: optional },
  PUBLIC_BANNER_TEXT: { public: true, schema: optional }
} as const
