import adapter from '@sveltejs/adapter-cloudflare'
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte'
import devtoolsJson from 'vite-plugin-devtools-json'
import tailwindcss from '@tailwindcss/vite'
import { sveltekit } from '@sveltejs/kit/vite'
import { sveltePhosphorOptimize } from 'phosphor-svelte/vite'
import { paraglideVitePlugin } from '@inlang/paraglide-js'

import { defineConfig, searchForWorkspaceRoot, type UserConfig } from 'vite'

import ports from '../../ports.json' with { type: 'json' }
import { paraglideOptions } from './paraglide.config.js'

export default defineConfig({
  server: {
    port: ports.editor,
    fs: {
      strict: false,
      allow: [searchForWorkspaceRoot(process.cwd())]
    }
  },
  define: {
    __ALLMAPS_EDITOR_VERSION__: JSON.stringify(process.env.npm_package_version)
  },
  plugins: [
    tailwindcss(),
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter(),
      env: {
        dir: '../..'
      },
      alias: { $lib: './src/lib' }
    }),
    sveltePhosphorOptimize(),
    paraglideVitePlugin(paraglideOptions),
    devtoolsJson()
  ],
  ssr: {
    noExternal: [
      'terra-draw',
      'terra-draw-maplibre-gl-adapter',
      'maplibre-gl',
      'maplibre-contour'
    ]
  },
  optimizeDeps: {
    include: ['sharedb-client-browser/dist/sharedb-client-umd.cjs']
  }
}) satisfies UserConfig
