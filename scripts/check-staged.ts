import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { ESLint } from 'eslint'
import * as prettier from 'prettier'

function git(...args: string[]) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 ** 2
  })
}

const files = git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z')
  .split('\0')
  .filter((file) => /\.(?:[cm]?[jt]sx?|svelte|css|mdx|ya?ml)$/.test(file))
  .filter(
    (file) => !/(^|\/)(pnpm-lock\.yaml|worker-configuration\.d\.ts)$/.test(file)
  )

const eslint = new ESLint()
const results: ESLint.LintResult[] = []
for (const file of files) {
  // Read the index so partially staged edits stay out of the check.
  const source = git('show', ':' + file)
  const options = await prettier.resolveConfig(file)
  const require = createRequire(resolve(file))
  const plugins = (options?.plugins ?? []).map((plugin) =>
    typeof plugin === 'string' ? require.resolve(plugin) : plugin
  )
  if (file.endsWith('.svelte') && !plugins.length) {
    plugins.push(require.resolve('prettier-plugin-svelte'))
  }
  if (
    !(await prettier.check(source, { ...options, plugins, filepath: file }))
  ) {
    console.error(`Prettier found formatting issues in ${file}`)
    process.exitCode = 1
  }
  if (/\.(?:[cm]?[jt]sx?|svelte)$/.test(file)) {
    results.push(
      ...(await eslint.lintText(source, { filePath: file, warnIgnored: false }))
    )
  }
}

if (results.some((result) => result.errorCount || result.warningCount)) {
  const formatter = await eslint.loadFormatter()
  console.error(await formatter.format(results))
  if (results.some((result) => result.errorCount)) process.exitCode = 1
}
