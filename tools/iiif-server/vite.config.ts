import adapter from '@sveltejs/adapter-node'
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte'
import { sveltekit } from '@sveltejs/kit/vite'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

function disableViteCors(): Plugin {
  return {
    name: 'disable-vite-cors',
    enforce: 'post',
    config() {
      return {
        server: {
          cors: false
        },
        preview: {
          cors: false
        }
      }
    }
  }
}

export default defineConfig({
  // Kit 3.5.2's verbose adapter logger uses an unsupported Node color (grey).
  logLevel: 'warn',
  server: {
    cors: false
  },
  preview: {
    cors: false
  },
  plugins: [
    tailwindcss(),
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter(),
      alias: { $lib: './src/lib' }
    }),
    disableViteCors()
  ]
})
