<script lang="ts">
  import { onMount } from 'svelte'
  import { page } from '$app/state'
  import { LoginMenu } from '@allmaps/ui/auth'

  import { authClient } from '$lib/auth-client.js'
  import type { LayoutData } from '../../routes/$types'

  const loginProviders: LayoutData['loginProviders'] = $derived(
    page.data.loginProviders ?? []
  )

  const signInProviders = $derived(
    loginProviders.map(({ provider, url }) => {
      const signInURL = new URL(url)
      signInURL.searchParams.set('returnTo', page.url.href)
      return { provider, url: signInURL.href }
    })
  )

  let lastLoginMethod = $state<string | null>(null)
  onMount(() => {
    lastLoginMethod = authClient.getLastUsedLoginMethod()
  })

  const emailSignIn = {
    async sendCode(email: string) {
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
    async verifyCode(email: string, otp: string) {
      const { error } = await authClient.signIn.emailOtp({ email, otp })
      if (error) {
        throw new Error(
          'The code is invalid or expired. Please try again or request a new code.'
        )
      }
      window.location.reload()
    }
  }

  async function signOut() {
    const { error } = await authClient.signOut()
    if (error) throw new Error(error.message)
    window.location.href = page.url.href
  }
</script>

<LoginMenu
  user={page.data.session?.user}
  {signInProviders}
  {lastLoginMethod}
  emailSignIn={page.data.emailOtpEnabled ? emailSignIn : undefined}
  onSignOut={signOut}
/>
