<script lang="ts">
  import { page } from '$app/state'
  import { LoginMenu } from '@allmaps/ui/auth'

  import { authClient } from '$lib/auth-client.js'

  async function signOut() {
    const { error } = await authClient.signOut()
    if (error) throw new Error(error.message)
    window.location.href = page.url.href
  }
</script>

<LoginMenu
  class="p-1.5 pointer-coarse:p-1 [&_svg]:size-full"
  user={page.data.session?.user}
  apiBaseUrl={page.data.env.PUBLIC_REST_BASE_URL}
  onSignOut={signOut}
/>
