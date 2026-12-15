import adapter from '@sveltejs/adapter-cloudflare'
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte'
import devtoolsJson from 'vite-plugin-devtools-json'
import tailwindcss from '@tailwindcss/vite'
import { sveltekit } from '@sveltejs/kit/vite'
import { sveltePhosphorOptimize } from 'phosphor-svelte/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter(),
      experimental: {
        remoteFunctions: true
      },
      env: {
        dir: '../..'
      },
      compilerOptions: { experimental: { async: true } },
      alias: { $lib: './src/lib' }
    }),
    sveltePhosphorOptimize(),
    devtoolsJson()
  ]
})
