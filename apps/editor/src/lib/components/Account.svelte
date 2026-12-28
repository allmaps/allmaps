<script lang="ts">
  import { page } from '$app/state'

  import { GithubLogo as GithubLogoIcon } from 'phosphor-svelte'

  import { getSessionState } from '$lib/state/session.svelte.js'
  import { m } from '$lib/paraglide/messages.js'

  const sessionState = getSessionState()

  let loginUrl = $derived(sessionState.loginUrl(page.url.href))
  let logoutUrl = $derived(sessionState.logoutUrl(page.url.href))
</script>

{#if sessionState.loaded}
  {#if sessionState.user}
    <div class="flex flex-row items-center gap-2 text-sm">
      <span
        class="hidden truncate md:inline-block"
        title={sessionState.user.name}
      >
        {sessionState.user.slug ?? sessionState.user.name}
      </span>
      {#if logoutUrl}
        <a class="underline" href={logoutUrl}>{m.sign_out()}</a>
      {/if}
    </div>
  {:else if loginUrl}
    <a
      class="flex flex-row items-center gap-1.5 rounded-full bg-gray-900 px-3 py-2 text-sm font-medium text-white transition-all hover:bg-gray-900/90 hover:shadow-md"
      href={loginUrl}
    >
      <GithubLogoIcon class="size-5 shrink-0" size="100%" weight="bold" />
      <span class="hidden sm:inline-block">{m.sign_in_with_github()}</span>
    </a>
  {/if}
{/if}
