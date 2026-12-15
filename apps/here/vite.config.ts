import adapter from '@sveltejs/adapter-cloudflare'
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte'
import devtoolsJson from 'vite-plugin-devtools-json'
import tailwindcss from '@tailwindcss/vite'
import { sveltekit } from '@sveltejs/kit/vite'
import { sveltePhosphorOptimize } from 'phosphor-svelte/vite'
import { qrcode } from 'vite-plugin-qrcode'

import { defineConfig, searchForWorkspaceRoot, type UserConfig } from 'vite'

import ports from '../../ports.json' with { type: 'json' }

export default defineConfig({
  server: {
    port: ports.here,
    fs: {
      strict: false,
      allow: [searchForWorkspaceRoot(process.cwd())]
    }
  },
  ssr: {
    noExternal: ['maplibre-gl']
  },
  plugins: [
    devtoolsJson(),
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
    qrcode(),
    // This is needed to serve the app over HTTPS
    process.env.SSL
      ? import('@vitejs/plugin-basic-ssl').then((module) => module.default())
      : undefined
  ]
}) satisfies UserConfig
