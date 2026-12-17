<script lang="ts">
  import { Button } from '@allmaps/ui/button'
  import DetailHeading from '$lib/components/DetailHeading.svelte'
  import { routes } from '$lib/routes.js'

  import type { PageProps } from './$types'

  let { data }: PageProps = $props()
</script>

<div class="max-w-4xl mx-auto px-4 py-8">
  <DetailHeading back="/profile" title="My lists">
    <Button href={routes.newProfileList()} variant="primary">New List</Button>
  </DetailHeading>

  <div class="bg-white rounded-lg shadow p-6">
    {#if data.lists.length === 0}
      <p class="text-sm text-gray-500 italic">
        No lists yet. <a
          href={routes.newProfileList()}
          class="text-blue-600 hover:underline">Create your first list.</a
        >
      </p>
    {:else}
      <div class="space-y-2">
        {#each data.lists as list (list.id)}
          <a
            href={routes.profileList(list.id)}
            class="flex items-center justify-between px-3 py-2 rounded border border-gray-200 hover:bg-gray-50 transition"
          >
            <div>
              <span class="text-sm font-medium">{list.label || list.name}</span>
              {#if list.label}
                <span class="ml-2 text-xs text-gray-400 font-mono"
                  >{list.name}</span
                >
              {/if}
            </div>
            <span class="text-xs text-gray-400">
              {new Date(list.createdAt).toLocaleDateString()}
            </span>
          </a>
        {/each}
      </div>
    {/if}
  </div>
</div>
