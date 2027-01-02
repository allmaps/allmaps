import { defineConfig } from 'vitest/config'

export default defineConfig({
  // maplibre-contour publishes its ESM entry under the module condition.
  ssr: { resolve: { conditions: ['module', 'node', 'development|production'] } }
})
