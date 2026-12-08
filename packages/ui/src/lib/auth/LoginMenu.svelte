<script lang="ts">
  import { tick } from 'svelte'
  import * as DropdownMenu from '../dropdown-menu.js'
  import LoginMenuTrigger from './LoginMenuTrigger.svelte'
  import LoginMenuItems from './LoginMenuItems.svelte'
  import LoginDialog from './LoginDialog.svelte'
  import type {
    AccountLink,
    LoginUser,
    SignInProvider,
    EmailSignInActions
  } from './types.js'

  let {
    class: className,
    user,
    sessionPending = false,
    apiBaseUrl,
    signInProviders,
    signInURL,
    emailSignIn,
    lastLoginMethod,
    accountLinks = [],
    onSignOut
  }: {
    class?: string
    user?: LoginUser | null
    sessionPending?: boolean
    apiBaseUrl?: string
    signInProviders?: SignInProvider[]
    signInURL?: string
    emailSignIn?: EmailSignInActions
    lastLoginMethod?: string | null
    accountLinks?: AccountLink[]
    onSignOut: () => void | Promise<void>
  } = $props()

  let accountTrigger = $state<HTMLButtonElement | null>(null)
  let accountMenu = $state<HTMLDivElement | null>(null)
  let guestTrigger = $state<HTMLButtonElement | null>(null)
  let loginOpen = $state(false)
  let sessionChecked = $state(false)
  let showGuestLogin = $derived(
    (sessionChecked || !sessionPending) &&
      (signInProviders === undefined ||
        signInProviders.length > 0 ||
        Boolean(signInURL || emailSignIn))
  )

  $effect(() => {
    // A background refresh can also report a pending signed-out session.
    if (!sessionPending) sessionChecked = true
  })

  $effect.pre(() => {
    if (
      !user &&
      (accountTrigger === document.activeElement ||
        accountMenu?.contains(document.activeElement))
    ) {
      void tick().then(() => guestTrigger?.focus())
    }
  })
</script>

{#if user}
  <DropdownMenu.Root pendingAnnouncement="Logging out…">
    <LoginMenuTrigger bind:ref={accountTrigger} {user} class={className} />
    <DropdownMenu.Content bind:ref={accountMenu} align="start">
      <LoginMenuItems {user} {accountLinks} {onSignOut} />
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{:else if showGuestLogin}
  <LoginMenuTrigger
    bind:ref={guestTrigger}
    class={className}
    onLogIn={() => (loginOpen = true)}
  />
  <LoginDialog
    bind:open={loginOpen}
    {apiBaseUrl}
    {signInProviders}
    {signInURL}
    {emailSignIn}
    {lastLoginMethod}
    returnFocus={guestTrigger}
  />
{/if}
