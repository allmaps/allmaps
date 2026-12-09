import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

// These suites exercise configuration, requests or mocked adapters without a
// migrated database. All other integration files receive the isolated template.
const unitSuites = [
  'test/account-linking.test.ts',
  'test/cli.test.ts',
  'test/email-render.test.ts',
  'test/live-import-auth.test.ts',
  'test/pg.test.ts',
  'test/postgres.test.ts',
  'test/request-database.test.ts',
  'test/response-cache.test.ts',
  'test/setup.test.ts',
  'worker/publisher-response.test.ts',
  'worker/queue.test.ts'
]
const lifecycleSuites = [
  'test/migrations*.test.ts',
  'test/node.test.ts',
  'test/node-startup.test.ts'
]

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
    projects: [
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['test/**/*.test.ts', 'worker/**/*.test.ts'],
          exclude: [...unitSuites, ...lifecycleSuites],
          globalSetup: ['./test/helpers/database-template.ts']
        }
      },
      {
        extends: true,
        test: { name: 'unit', include: unitSuites }
      },
      {
        extends: true,
        test: { name: 'lifecycle', include: lifecycleSuites }
      }
    ],
    setupFiles: ['./test/helpers/setup.ts'],
    testTimeout: 30000,
    hookTimeout: 60000,
    pool: 'forks',
    isolate: true,
    fileParallelism: true,
    maxWorkers: 2
  }
})
