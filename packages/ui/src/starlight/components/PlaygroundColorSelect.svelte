<script lang="ts">
  import { shades } from '@allmaps/tailwind'
  import PlaygroundSelect from './PlaygroundSelect.svelte'
  import {
    backgroundColors,
    backgroundLabels
  } from './playground-backgrounds.js'

  type Props = {
    label: string
    value: keyof typeof shades
  }

  let { label, value = $bindable() }: Props = $props()
</script>

<PlaygroundSelect
  {label}
  options={Object.keys(shades)}
  labels={backgroundLabels}
  swatches={backgroundColors}
  bind:value
/>
