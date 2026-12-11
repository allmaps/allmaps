import { compile, type CompilerOptions } from '@inlang/paraglide-js'

export const paraglideOptions = {
  project: './project.inlang',
  outdir: './src/lib/paraglide',
  emitTsDeclarations: true,
  isServer: "import.meta.env?.SSR ?? typeof window === 'undefined'",
  strategy: ['custom-queryParam', 'cookie', 'preferredLanguage', 'baseLocale']
} satisfies CompilerOptions

if (import.meta.main) {
  await compile(paraglideOptions)
}
