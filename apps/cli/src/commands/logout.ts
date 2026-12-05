import { Command } from '@commander-js/extra-typings'
import { createCliAuth, defaultApiUrl } from '../lib/auth.ts'

export function logout() {
  return new Command('logout')
    .summary('revoke your CLI session and remove saved login')
    .option('--api-url <url>', 'Allmaps API URL', defaultApiUrl)
    .action(async (options) => {
      await createCliAuth(options.apiUrl).logout()
      console.error('Signed out of the Allmaps CLI.')
    })
}
