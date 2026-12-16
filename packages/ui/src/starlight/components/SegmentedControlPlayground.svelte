<script module lang="ts">
  import type { shades } from '@allmaps/tailwind'
  import { svelteExample } from './playground-usage.js'

  type Color = keyof typeof shades

  function colorOption(color: Color) {
    return color === 'pink' ? '' : `, color: '${color}'`
  }

  export function formatUsage(
    value = 'map',
    showIcons = false,
    disabled = false,
    mapColor: Color = 'pink',
    imageColor: Color = 'pink'
  ) {
    const imports = [
      "import { SegmentedControl } from '@allmaps/ui/segmented-control'"
    ]
    if (showIcons) {
      imports.push(
        "import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon'",
        "import ImageIcon from 'phosphor-svelte/lib/ImageIcon'"
      )
    }
    const content = showIcons
      ? `>
  {#snippet children({ value, label })}
    {@const Icon = value === 'map' ? GlobeIcon : ImageIcon}
    <Icon class="mr-2 size-5" aria-hidden="true" />
    {label}
  {/snippet}
</SegmentedControl>`
      : '/>'
    return svelteExample(
      [...imports, '', `let view = $state('${value}')`],
      `<SegmentedControl
  aria-label="View"
  items={[
    { value: 'map', label: 'Map'${colorOption(mapColor)} },
    { value: 'image', label: 'Image'${colorOption(imageColor)} }
  ]}${disabled ? '\n  disabled' : ''}
  bind:value={view}
${content}`
    )
  }
</script>

<script lang="ts">
  import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon'
  import ImageIcon from 'phosphor-svelte/lib/ImageIcon'
  import { Checkbox } from '$lib/checkbox.js'
  import { SegmentedControl } from '$lib/segmented-control.js'
  import Playground from './Playground.svelte'
  import PlaygroundColorSelect from './PlaygroundColorSelect.svelte'

  let view = $state('map')
  let mapColor = $state<Color>('pink')
  let imageColor = $state<Color>('pink')
  let showIcons = $state(false)
  let disabled = $state(false)
</script>

{#snippet withIcon({ value, label }: { value: string; label: string })}
  {@const Icon = value === 'map' ? GlobeIcon : ImageIcon}
  <Icon class="mr-2 size-5" aria-hidden="true" />
  {label}
{/snippet}

<Playground
  usage={formatUsage(view, showIcons, disabled, mapColor, imageColor)}
>
  {#snippet preview()}
    <SegmentedControl
      aria-label="View"
      items={[
        { value: 'map', label: 'Map', color: mapColor },
        { value: 'image', label: 'Image', color: imageColor }
      ]}
      children={showIcons ? withIcon : undefined}
      {disabled}
      bind:value={view}
    />
  {/snippet}
  {#snippet controls()}
    <Checkbox bind:checked={showIcons}>Show icons</Checkbox>
    <Checkbox bind:checked={disabled}>Disabled</Checkbox>
  {/snippet}
  {#snippet secondColumn()}
    <PlaygroundColorSelect label="Map color" bind:value={mapColor} />
    <PlaygroundColorSelect label="Image color" bind:value={imageColor} />
  {/snippet}
</Playground>
