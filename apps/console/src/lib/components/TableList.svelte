<script lang="ts" generics="Item">
  import type { Snippet } from 'svelte'

  let {
    items,
    label,
    children
  }: {
    items: Item[]
    label: string
    children: Snippet<[Item]>
  } = $props()

  let expanded = $state(false)
</script>

{#if items.length}
  <div class="flex items-center gap-1">
    {@render children(items[0])}
    {#if items.length > 1}
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={expanded
          ? `Show fewer ${label}`
          : `Show all ${items.length} ${label}`}
        class="shrink-0 cursor-pointer rounded bg-gray-100 px-1.5 py-0.5 font-sans text-xs font-medium text-gray-700 hover:bg-gray-200 focus-visible:outline-pink-600"
        onclick={() => (expanded = !expanded)}
      >
        {expanded ? 'Less' : `+${items.length - 1}`}
      </button>
    {/if}
  </div>
  {#if expanded}
    <div class="mt-1 flex flex-col items-start gap-1">
      {#each items.slice(1) as item (item)}
        {@render children(item)}
      {/each}
    </div>
  {/if}
{/if}
