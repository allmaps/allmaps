<script lang="ts">
  import { getContext, tick } from 'svelte'
  import Envelope from 'phosphor-svelte/lib/EnvelopeIcon'
  import GithubLogo from 'phosphor-svelte/lib/GithubLogoIcon'
  import GoogleLogo from 'phosphor-svelte/lib/GoogleLogoIcon'
  import AllmapsLogo from '../components/AllmapsLogo.svelte'
  import * as Dialog from '../dialog.js'
  import Button from '../components/ui/button/button.svelte'
  import { fetchLoginMethods, loginMethodLoaderKey } from './login-methods.js'
  import { createLoginActions } from './login-actions.js'
  import EmailSignIn from './EmailSignIn.svelte'
  import type { EmailSignInActions, SignInProvider } from './types.js'

  let {
    open = $bindable(false),
    apiBaseUrl = 'https://api.allmaps.org',
    signInProviders,
    signInURL,
    emailSignIn: providedEmailSignIn,
    lastLoginMethod: providedLastLoginMethod,
    returnFocus
  }: {
    open?: boolean
    apiBaseUrl?: string
    signInProviders?: SignInProvider[]
    signInURL?: string
    emailSignIn?: EmailSignInActions
    lastLoginMethod?: string | null
    returnFocus?: HTMLElement | null
  } = $props()
  let emailSelected = $state(false)
  let emailButton = $state<HTMLButtonElement | HTMLAnchorElement | null>(null)

  async function showLoginMethods() {
    emailSelected = false
    await tick()
    emailButton?.focus()
  }

  $effect(() => {
    if (!open) emailSelected = false
  })

  let discovered = $state<{
    providers: SignInProvider[]
    emailSignIn?: EmailSignInActions
    lastLoginMethod: string | null
  }>()
  const loadMethods =
    getContext<typeof fetchLoginMethods>(loginMethodLoaderKey) ??
    fetchLoginMethods
  let retry = $state<() => void>()
  let providers = $derived(signInProviders ?? discovered?.providers ?? [])
  let emailSignIn = $derived(providedEmailSignIn ?? discovered?.emailSignIn)
  let lastLoginMethod = $derived(
    providedLastLoginMethod === undefined
      ? discovered?.lastLoginMethod
      : providedLastLoginMethod
  )
  let loading = $derived(
    !signInProviders && !signInURL && !discovered && !retry
  )

  $effect(() => {
    discovered = undefined
    retry = undefined
    if (!open || signInProviders !== undefined || signInURL) return

    const controller = new AbortController()
    const baseUrl = apiBaseUrl
    async function load() {
      retry = undefined
      try {
        const returnTo = window.location.href
        const endpoint = new URL(baseUrl, returnTo)
        const methods = await loadMethods(
          endpoint.href,
          returnTo,
          controller.signal
        )
        if (controller.signal.aborted) return
        const { emailSignIn, lastLoginMethod } = createLoginActions(endpoint)
        const emailOtpEnabled = methods.some(
          (method) => method.type === 'email-otp'
        )
        discovered = {
          providers: methods.filter((method) => method.type === 'oauth'),
          emailSignIn: emailOtpEnabled ? emailSignIn : undefined,
          lastLoginMethod
        }
      } catch {
        if (!controller.signal.aborted) retry = load
      }
    }

    void load()
    return () => controller.abort()
  })
</script>

<Dialog.Root bind:open>
  <Dialog.Content
    class="max-h-[calc(100dvh-2rem)] overflow-y-auto font-allmaps-ui sm:max-w-sm"
    finalFocus={returnFocus ?? undefined}
  >
    <Dialog.Header>
      <Dialog.Title class="flex items-center gap-2 pe-6">
        <AllmapsLogo alt="" class="size-8 shrink-0" />
        {emailSelected ? 'Log in with email' : 'Log in to Allmaps'}
      </Dialog.Title>
      <Dialog.Description aria-live="polite">
        {#if emailSelected}Use a one-time code to log in.
        {:else if loading}Loading login methods…
        {:else if retry}Could not load login methods.
        {:else if providers.length || signInURL || emailSignIn}Choose how you
          want to log in.
        {:else}No login methods are available.{/if}
      </Dialog.Description>
    </Dialog.Header>
    <div class="grid gap-3">
      {#if emailSelected && emailSignIn && open}
        <EmailSignIn actions={emailSignIn} />
        <Button onclick={showLoginMethods}>Back to login methods</Button>
      {:else}
        {#if retry}
          <Button onclick={retry}>Try again</Button>
        {/if}
        {#each providers as { provider, url } (provider)}
          <Button href={url}>
            {#snippet icon()}
              {#if provider === 'google'}<GoogleLogo class="size-5" />
              {:else if provider === 'github'}<GithubLogo class="size-5" />{/if}
            {/snippet}
            Continue with {provider === 'google'
              ? 'Google'
              : provider === 'github'
                ? 'GitHub'
                : provider}
            {#if lastLoginMethod === provider}
              <span class="text-xs font-normal text-muted-foreground"
                >Last used</span
              >
            {/if}
          </Button>
        {:else}
          {#if signInURL}
            <Button href={signInURL}>Continue to log in</Button>
          {/if}
        {/each}
        {#if emailSignIn}
          <Button bind:ref={emailButton} onclick={() => (emailSelected = true)}>
            {#snippet icon()}<Envelope class="size-5" />{/snippet}
            Continue with email
            {#if lastLoginMethod === 'email-otp'}
              <span class="text-xs font-normal text-muted-foreground"
                >Last used</span
              >
            {/if}
          </Button>
        {/if}
      {/if}
    </div>
  </Dialog.Content>
</Dialog.Root>
