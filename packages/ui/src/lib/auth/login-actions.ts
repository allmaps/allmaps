import {
  emailOTPClient,
  lastLoginMethodClient
} from 'better-auth/client/plugins'
import { createAllmapsAuthClient } from '../auth-client.js'
import type { EmailSignInActions } from './types.js'

export function createLoginActions(apiBaseUrl: URL) {
  const { hostname, href } = apiBaseUrl
  const authClient = createAllmapsAuthClient(
    href,
    emailOTPClient(),
    lastLoginMethodClient({
      cookieName: `allmaps.last_login.${hostname}`,
      domain: hostname.endsWith('.allmaps.org') ? 'allmaps.org' : undefined
    })
  )

  const emailSignIn: EmailSignInActions = {
    async sendCode(email) {
      const { error } = await authClient.emailOtp.sendVerificationOtp({
        email,
        type: 'sign-in'
      })
      if (error) {
        throw new Error(
          error.status === 429
            ? 'Please wait a minute before requesting another code.'
            : 'We could not send your code. Please try again.'
        )
      }
    },
    async verifyCode(email, otp) {
      const { error } = await authClient.signIn.emailOtp({ email, otp })
      if (error) {
        throw new Error(
          'The code is invalid or expired. Please try again or request a new code.'
        )
      }
      window.location.reload()
    }
  }

  return { emailSignIn, lastLoginMethod: authClient.getLastUsedLoginMethod() }
}
