import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [
    {
      name: 'jsquash-worker-wasm',
      enforce: 'pre',
      load(id) {
        // Match Wrangler's compiled Wasm module imports in the Node test runtime.
        if (id.includes('/@jsquash/') && id.endsWith('.wasm'))
          return `import { readFileSync } from 'node:fs'
          export default new WebAssembly.Module(readFileSync(${JSON.stringify(id)}))`
      }
    }
  ],
  resolve: {
    alias: {
      '@allmaps/api-shared/db': fileURLToPath(
        new URL('../../packages/api-shared/src/db.ts', import.meta.url)
      ),
      '@allmaps/api-rest': fileURLToPath(
        new URL('../../apis/rest/src/app.ts', import.meta.url)
      ),
      '@allmaps/api-annotations': fileURLToPath(
        new URL('../../apis/annotations/src/app.ts', import.meta.url)
      )
    }
  },
  test: {
    server: { deps: { inline: [/@jsquash/] } },
    include: ['test/**/*.test.ts', 'worker/**/*.test.ts'],
    globalSetup: ['./test/helpers/database-template.ts'],
    setupFiles: ['./test/helpers/setup.ts'],
    testTimeout: 30000,
    hookTimeout: 60000,
    pool: 'forks',
    isolate: true,
    fileParallelism: true,
    maxWorkers: 2
  }
})
