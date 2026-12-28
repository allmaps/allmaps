<script lang="ts">
  import CrosshairIcon from 'phosphor-svelte/lib/CrosshairIcon'
  import SpinnerGapIcon from 'phosphor-svelte/lib/SpinnerGapIcon'
  import XIcon from 'phosphor-svelte/lib/XIcon'
  import { Button } from '../../../button.js'
  import type { LocationState } from '../../../state/location.svelte.js'

  let {
    location,
    disabled = false
  }: {
    location: LocationState
    disabled?: boolean
  } = $props()

  let primary = $state<HTMLButtonElement | HTMLAnchorElement | null>(null)
  let browsing = $derived(location.mode === 'browsing')
  let label = $derived(
    browsing
      ? 'Recenter on my location'
      : location.pending
        ? 'Cancel location request'
        : location.active
          ? 'Stop tracking my location'
          : 'Find my location'
  )
  let message = $state('')

  $effect(() => {
    const current = location
    return () => current.stop()
  })

  $effect(() => {
    message = location.error
    if (!location.error) return
    const timeout = setTimeout(() => (message = ''), 6000)
    return () => clearTimeout(timeout)
  })
</script>

<div class="relative flex">
  <Button
    bind:ref={primary}
    variant="map"
    iconOnly
    aria-label={label}
    aria-busy={location.pending}
    title={label}
    active={location.active && !browsing}
    {disabled}
    onclick={() => (browsing ? location.follow() : location.toggle())}
  >
    {#if location.pending}
      <SpinnerGapIcon aria-hidden="true" class="motion-safe:animate-spin" />
    {:else}
      <CrosshairIcon aria-hidden="true" />
    {/if}
  </Button>
  {#if message}
    <span
      role="alert"
      class="absolute bottom-full start-1/2 mb-2 w-48 -translate-x-1/2 rounded-lg bg-white px-3 py-2 text-sm text-gray-900 shadow-md"
    >
      {message}
    </span>
  {/if}
</div>
{#if browsing}
  <div
    class="flex max-h-11 max-w-11 items-center justify-center overflow-clip focus-within:overflow-visible motion-safe:transition-[max-height,max-width,opacity] motion-safe:starting:max-h-0 motion-safe:starting:max-w-0 motion-safe:starting:opacity-0"
  >
    <Button
      variant="map"
      iconOnly
      aria-label="Stop tracking my location"
      title="Stop tracking my location"
      onclick={() => {
        location.stop()
        primary?.focus({ preventScroll: true })
      }}
    >
      <XIcon aria-hidden="true" />
    </Button>
  </div>
{/if}
