<script lang="ts">
  import * as Tooltip from '@allmaps/ui/tooltip'

  import type { Snippet } from 'svelte'

  let {
    label,
    imageUrl,
    imageAlt = '',
    showLabel = true,
    children
  }: {
    label: string
    imageUrl?: string
    imageAlt?: string
    showLabel?: boolean
    children: Snippet
  } = $props()
</script>

<Tooltip.Root delay={200}>
  <Tooltip.Trigger
    aria-label={label}
    class="inline-flex rounded-sm focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 focus-visible:outline-none"
  >
    {@render children()}
  </Tooltip.Trigger>

  <Tooltip.Content side="top" class="max-w-80">
    {#if imageUrl}
      <div
        class:mb-1.5={showLabel}
        class="flex h-20 w-40 items-center justify-center overflow-hidden rounded bg-white p-2"
      >
        <img
          src={imageUrl}
          alt={imageAlt}
          class="max-h-full max-w-full object-contain"
          loading="lazy"
          referrerpolicy="no-referrer"
        />
      </div>
    {/if}
    {#if showLabel}
      <span class="break-all">{label}</span>
    {/if}
  </Tooltip.Content>
</Tooltip.Root>
