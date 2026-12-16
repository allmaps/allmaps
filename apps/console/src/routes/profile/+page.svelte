<script lang="ts">
  import Profile from '$lib/components/Profile.svelte'
  import type { PageProps } from './$types'

  let { data }: PageProps = $props()
</script>

<div class="px-4 py-12 sm:px-6">
  <Profile user={data.user} />
</div>
