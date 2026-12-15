import adapter from '@sveltejs/adapter-cloudflare'
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte'
import { defineConfig, searchForWorkspaceRoot, type UserConfig } from 'vite'

import devtoolsJson from 'vite-plugin-devtools-json'
import tailwindcss from '@tailwindcss/vite'
import { sveltekit } from '@sveltejs/kit/vite'
import { sveltePhosphorOptimize } from 'phosphor-svelte/vite'

import ports from '../../ports.json' with { type: 'json' }

export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: ports.viewer,
    fs: {
      strict: false,
      allow: [searchForWorkspaceRoot(process.cwd())]
    }
  },
  ssr: {
    noExternal: ['maplibre-gl', 'maplibre-contour']
  },
  define: {
    __ALLMAPS_VIEWER_VERSION__: JSON.stringify(process.env.npm_package_version)
  },
  plugins: [
    tailwindcss(),
    sveltekit({
      preprocess: vitePreprocess(),
      compilerOptions: {
        experimental: {
          async: true
        }
      },
      adapter: adapter(),
      env: {
        dir: '../..'
      },
      alias: { $lib: './src/lib' }
    }),
    sveltePhosphorOptimize(),
    devtoolsJson()
  ]
}) satisfies UserConfig
