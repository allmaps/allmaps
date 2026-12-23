<script lang="ts">
  import { Progress } from '@ui-sdk/svelte/progress'
  import { themeColors, type shades } from '@allmaps/tailwind'

  type Props = {
    color?: keyof typeof shades
  }

  let { color = 'pink' }: Props = $props()
</script>

<Progress
  aria-label="Loading page"
  class="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 motion-safe:animate-pulse"
  style="background-color: {themeColors[color]}"
/>
