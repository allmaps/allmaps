import type { Config } from 'tailwindcss'

export default {
  content: [
    './src/**/*.{astro,html,js,jsx,md,mdx,svelte,ts,tsx,vue}',
    './node_modules/@allmaps/ui/dist/**/*.{html,js,svelte,ts}'
  ]
} satisfies Config
