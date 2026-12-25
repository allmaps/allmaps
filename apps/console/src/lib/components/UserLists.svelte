<script lang="ts">
  import { Button } from '@allmaps/ui/button'
  import { routes } from '$lib/routes.js'

  import type { ListSummary } from '$lib/types.js'

  type Props = {
    lists: ListSummary[]
  }

  let { lists }: Props = $props()
</script>

<div class="bg-white rounded-lg shadow p-6">
  <div class="flex items-center justify-between mb-4">
    <h2 class="text-xl font-semibold">My Lists</h2>
    <Button href={routes.newProfileList()} variant="primary">New List</Button>
  </div>
  {#if lists.length === 0}
    <p class="text-sm text-gray-500 italic">No lists yet.</p>
  {:else}
    <div class="space-y-2">
      {#each lists as list (list.id)}
        <a
          href={routes.profileList(list.id)}
          class="flex items-center justify-between px-3 py-2 rounded border border-gray-200 hover:bg-gray-50 transition"
        >
          <span class="text-sm font-medium">{list.label || list.name}</span>
          {#if list.label}
            <span class="text-xs text-gray-400 font-mono">{list.name}</span>
          {/if}
        </a>
      {/each}
      <div class="pt-1">
        <a
          href={routes.profileLists()}
          class="text-sm text-blue-600 hover:underline"
        >
          View all lists &rarr;
        </a>
      </div>
    </div>
  {/if}
</div>
