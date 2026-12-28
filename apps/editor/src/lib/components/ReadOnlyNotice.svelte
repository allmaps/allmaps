<script lang="ts">
  import { page } from '$app/state'

  import { getSessionState } from '$lib/state/session.svelte.js'
  import { getMapsState } from '$lib/state/maps.svelte.js'
  import { m } from '$lib/paraglide/messages.js'

  const sessionState = getSessionState()
  const mapsState = getMapsState()

  let loginUrl = $derived(sessionState.loginUrl(page.url.href))
</script>

{#if sessionState.loaded && (!sessionState.canEdit || mapsState.editRefused)}
  <div
    role="status"
    class="bg-yellow-100 px-4 py-2 text-center text-sm text-gray-900"
  >
    {#if sessionState.canEdit}
      {m.edit_not_saved_sign_in_again()}
    {:else if loginUrl}
      <a class="underline" href={loginUrl}>{m.read_only_sign_in_to_edit()}</a>
    {:else if sessionState.user}
      {m.read_only_sign_in_to_edit()}
    {:else}
      {m.read_only_no_login()}
    {/if}
  </div>
{/if}
