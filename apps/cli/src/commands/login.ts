import { Command } from '@commander-js/extra-typings'
import { createCliAuth, defaultApiUrl } from '../lib/auth.ts'

export function login() {
  return new Command('login')
    .summary('sign in to Allmaps through your browser')
    .option('--api-url <url>', 'Allmaps API URL', defaultApiUrl)
    .option('--no-browser', 'print the login URL without opening a browser')
    .action(async (options) => {
      const controller = new AbortController()
      const cancel = () => controller.abort()
      process.once('SIGINT', cancel)
      process.once('SIGTERM', cancel)
      try {
        const session = await createCliAuth(options.apiUrl, {
          signal: controller.signal
        }).login(options.browser)
        console.error(
          `Signed in as ${session.user.name || session.user.email || session.user.id}.`
        )
      } finally {
        process.removeListener('SIGINT', cancel)
        process.removeListener('SIGTERM', cancel)
      }
    })
}
