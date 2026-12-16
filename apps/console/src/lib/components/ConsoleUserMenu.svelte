<script lang="ts">
  import { page } from '$app/state'
  import { LoginMenu } from '@allmaps/ui/auth'

  import { authClient } from '$lib/auth-client.js'
  import ImpersonationStatus from './ImpersonationStatus.svelte'

  const user = $derived(page.data.session?.user)

  async function signOut() {
    const { error } = await authClient.signOut()
    if (error) throw new Error(error.message)
    window.location.href = page.url.href
  }
</script>

<div class="flex min-w-0 items-center gap-2">
  {#if page.data.isImpersonating && user}
    <ImpersonationStatus name={user.name || user.email || user.id} />
  {/if}
  <LoginMenu
    class="p-1.5 pointer-coarse:p-1 [&_svg]:size-full"
    {user}
    apiBaseUrl={page.data.env.PUBLIC_REST_BASE_URL}
    onSignOut={signOut}
  />
</div>
