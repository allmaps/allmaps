import { Command } from '@commander-js/extra-typings'
import { createCliAuth, defaultApiUrl, normalizeApiUrl } from '../lib/auth.ts'

export function whoami() {
  return new Command('whoami')
    .summary('show the account signed in to the CLI')
    .option('--api-url <url>', 'Allmaps API URL', defaultApiUrl)
    .option('--json', 'print account and session expiry as JSON')
    .action(async (options) => {
      const session = await createCliAuth(options.apiUrl).whoami()
      if (options.json) {
        console.log(
          JSON.stringify(
            { apiUrl: normalizeApiUrl(options.apiUrl), ...session },
            null,
            2
          )
        )
      } else {
        console.log(session.user.name || session.user.email || session.user.id)
        if (session.user.email) console.log(session.user.email)
        console.log(`API: ${normalizeApiUrl(options.apiUrl)}`)
        console.log(`Session expires: ${session.session.expiresAt}`)
        if (session.session.cliExpiresAt)
          console.log(
            `Browser approval expires: ${session.session.cliExpiresAt}`
          )
      }
    })
}
