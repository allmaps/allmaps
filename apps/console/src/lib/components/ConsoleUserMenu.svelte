<script lang="ts">
  import { page } from '$app/state'
  import { LoginMenu } from '@allmaps/ui/auth'

  import { getUserId } from '$lib/organizations.js'
  import { routes } from '$lib/routes.js'
  import { authClient } from '$lib/auth-client.js'
  import ImpersonationStatus from './ImpersonationStatus.svelte'

  const user = $derived(page.data.session?.user)

  const profileUrl = $derived(
    user && page.data.isAdmin
      ? routes.user(getUserId(user.id))
      : page.data.canViewOrganizations
        ? routes.profile()
        : routes.home()
  )

  async function signOut() {
    const { error } = await authClient.signOut()
    if (error) throw new Error(error.message)
    window.location.href = page.url.href
  }
</script>

<div
  class="col-start-3 row-start-1 flex min-w-0 max-w-48 items-center justify-end gap-2"
>
  {#if page.data.isImpersonating && user}
    <ImpersonationStatus name={user.name || user.email || user.id} />
  {/if}
  <LoginMenu
    class="p-1.5 pointer-coarse:p-1 [&_svg]:size-full"
    {user}
    accountLinks={[{ label: 'Profile', href: profileUrl }]}
    apiBaseUrl={page.data.env.PUBLIC_REST_BASE_URL}
    onSignOut={signOut}
  />
</div>
