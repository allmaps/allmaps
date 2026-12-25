<script module lang="ts">
  import type { shades } from '@allmaps/tailwind'
  import { svelteExample } from './playground-usage.js'

  type Color = keyof typeof shades

  export function formatUsage(color: Color = 'pink') {
    const attribute = color === 'pink' ? '' : ` color="${color}"`
    return svelteExample(
      [
        "import { navigating } from '$app/state'",
        "import { PageLoadingBar } from '@allmaps/ui'"
      ],
      `{#if navigating.to && navigating.from?.url.pathname !== navigating.to.url.pathname}
  <PageLoadingBar${attribute} />
{/if}`
    )
  }
</script>

<script lang="ts">
  import { Button } from '$lib/button.js'
  import PageLoadingBar from '$lib/components/PageLoadingBar.svelte'
  import PopupPortal from '$lib/components/ui/popup-portal.svelte'
  import Playground from './Playground.svelte'
  import PlaygroundColorSelect from './PlaygroundColorSelect.svelte'

  let loading = $state(false)
  let color = $state<Color>('pink')
</script>

<PopupPortal>
  {#if loading}
    <PageLoadingBar {color} />
  {/if}
</PopupPortal>

<Playground usage={formatUsage(color)}>
  {#snippet preview()}
    <Button onclick={() => (loading = !loading)}>
      {loading ? 'Hide loading bar' : 'Show loading bar'}
    </Button>
  {/snippet}
  {#snippet controls()}
    <PlaygroundColorSelect label="Bar color" bind:value={color} />
  {/snippet}
</Playground>
