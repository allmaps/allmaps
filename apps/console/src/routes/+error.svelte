<script lang="ts">
  import { invalidateAll } from '$app/navigation'
  import { page } from '$app/state'
  import { LoginDialog } from '@allmaps/ui/auth'
  import { Button } from '@allmaps/ui/button'
  import WarningCircleIcon from 'phosphor-svelte/lib/WarningCircleIcon'
  import { routes } from '$lib/routes.js'

  let loginOpen = $state(false)
  let loginButton = $state<HTMLButtonElement | HTMLAnchorElement | null>(null)

  const heading = $derived.by(() => {
    if (page.status === 401) return 'Sign in to continue'
    if (page.status === 403) return 'Access denied'
    if (page.status === 404) return 'Page not found'
    if (page.status === 429) return 'Too many requests'
    return 'Couldn’t load this page'
  })
</script>

<svelte:head>
  <title>{heading} · Allmaps Console</title>
</svelte:head>

<div class="mx-auto max-w-lg px-4 py-12 sm:py-20">
  <section
    aria-labelledby="error-title"
    class="rounded-xl border border-gray-200 bg-white p-6 font-sans shadow-sm sm:p-8"
  >
    <div class="flex items-center gap-2 text-sm font-medium text-red">
      <WarningCircleIcon size={20} aria-hidden="true" />
      Error {page.status}
    </div>
    <h1 id="error-title" class="mt-3 text-2xl font-medium">{heading}</h1>
    <p class="mt-2 text-gray-700">
      {#if page.status === 401}
        Sign in to your Allmaps account to view this page.
      {:else if page.status === 403}
        Your account doesn’t have permission to view this page.
      {:else if page.status === 404}
        Check the link or return to Console to find what you need.
      {:else if page.status === 429 || page.status >= 500}
        Please wait a moment and try again.
      {:else}
        Check the link or return to Console and try again.
      {/if}
    </p>
    <div class="mt-6 flex flex-wrap gap-2">
      {#if page.status === 401}
        <Button
          variant="primary"
          bind:ref={loginButton}
          onclick={() => (loginOpen = true)}>Sign in</Button
        >
        <LoginDialog
          bind:open={loginOpen}
          apiBaseUrl={page.data.env.PUBLIC_REST_BASE_URL}
          returnFocus={loginButton}
        />
      {:else if page.status === 429 || page.status >= 500}
        <Button onclick={() => invalidateAll()} variant="primary"
          >Try again</Button
        >
      {/if}
      <Button href={routes.home()}>Back to homepage</Button>
    </div>
  </section>
</div>
