import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { compile, compileModule } from 'svelte/compiler'

export const browserSvelteLoader = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith('?url') || specifier.endsWith('.css')) {
      return {
        url: 'data:text/javascript,export default ' + JSON.stringify(specifier),
        shortCircuit: true
      }
    }
    const browserContext = {
      ...context,
      conditions: [...context.conditions, 'browser', 'svelte']
    }
    try {
      return next(specifier, browserContext)
    } catch (error) {
      if (!specifier.startsWith('.')) throw error
      if (specifier.endsWith('.js'))
        return next(specifier.slice(0, -3) + '.ts', browserContext)
      return next(specifier + '.js', browserContext)
    }
  },
  load(url, context, next) {
    if (
      url.endsWith('.svelte') ||
      url.endsWith('.svelte.js') ||
      url.endsWith('.svelte.ts')
    ) {
      const filename = fileURLToPath(url)
      const source = readFileSync(filename, 'utf8')
      const compiler = url.endsWith('.svelte') ? compile : compileModule
      return {
        format: 'module',
        source: compiler(
          url.endsWith('.ts') ? stripTypeScriptTypes(source) : source,
          {
            filename,
            generate: 'client'
          }
        ).js.code,
        shortCircuit: true
      }
    }
    return next(url, context)
  }
})
