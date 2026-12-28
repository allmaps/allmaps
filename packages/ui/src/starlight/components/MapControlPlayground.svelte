<script module lang="ts">
  import { svelteExample } from './playground-usage.js'

  export function formatUsage({
    orientation = 'horizontal',
    rounded = 'full',
    disabled = false
  } = {}) {
    const props = [
      orientation === 'vertical' && 'orientation="vertical"',
      rounded === 'rounded' && 'rounded="rounded"'
    ]
      .filter(Boolean)
      .map((prop) => ' ' + prop)
      .join('')
    const unavailable = disabled ? ' disabled' : ''
    return svelteExample(
      [
        "import { Button } from '@allmaps/ui/button'",
        "import { MapControl } from '@allmaps/ui/map-control'",
        "import { OpacitySlider } from '@allmaps/ui/opacity-slider'",
        "import { Toggle } from '@allmaps/ui/toggle'",
        "import ArrowCounterClockwiseIcon from 'phosphor-svelte/lib/ArrowCounterClockwiseIcon'",
        "import TextAaIcon from 'phosphor-svelte/lib/TextAaIcon'",
        '',
        'let opacity = $state(1)',
        'let highlight = $state(true)',
        '',
        'function reset() {',
        '  opacity = 1',
        '  highlight = true',
        '}'
      ],
      `<MapControl label="Map layers"${props}>
  <OpacitySlider variant="map" bind:opacity${unavailable} />
  <Toggle variant="map" aria-label="Highlight text" bind:pressed={highlight}${unavailable}>
    <TextAaIcon aria-hidden="true" />
  </Toggle>
  <Button variant="map" iconOnly aria-label="Reset layers" onclick={reset}${unavailable}>
    <ArrowCounterClockwiseIcon aria-hidden="true" />
  </Button>
</MapControl>`
    )
  }
</script>

<script lang="ts">
  import { Button } from '$lib/button.js'
  import { Checkbox } from '$lib/checkbox.js'
  import { MapControl } from '$lib/map-control.js'
  import { OpacitySlider } from '$lib/opacity-slider.js'
  import { Toggle, type Rounded } from '$lib/toggle.js'
  import ArrowCounterClockwiseIcon from 'phosphor-svelte/lib/ArrowCounterClockwiseIcon'
  import TextAaIcon from 'phosphor-svelte/lib/TextAaIcon'
  import mapCrop from '../../../../../apps/docs/public/examples/ocr/san-francisco-crop.jpg?url'
  import textPolygons from '../../../../../apps/docs/public/examples/ocr/san-francisco-polygons.svg?url'
  import Playground from './Playground.svelte'
  import PlaygroundSelect from './PlaygroundSelect.svelte'

  let orientation = $state<'horizontal' | 'vertical'>('horizontal')
  let rounded = $state<Rounded>('full')
  let disabled = $state(false)
  let opacity = $state(1)
  let highlight = $state(true)

  function reset() {
    opacity = 1
    highlight = true
  }
</script>

<Playground usage={formatUsage({ orientation, rounded, disabled })}>
  {#snippet preview()}
    <figure
      class="m-0 w-full max-w-md overflow-hidden rounded-lg border border-border bg-white text-black"
    >
      <div class="relative">
        <div class="relative min-h-48 overflow-hidden">
          <img
            src={mapCrop}
            alt="Detail of a 1905 San Francisco fire insurance map"
            class="block min-h-48 w-full object-cover"
            style:opacity
          />
          {#if highlight}
            <img
              src={textPolygons}
              alt="Outlined text on the map"
              class="pointer-events-none absolute inset-0 size-full object-cover"
            />
          {/if}
        </div>
        <MapControl
          label="Map layers"
          {orientation}
          {rounded}
          class="absolute right-3 bottom-3"
        >
          <OpacitySlider variant="map" bind:opacity {disabled} />
          <Toggle
            variant="map"
            aria-label="Highlight text"
            title="Highlight text"
            bind:pressed={highlight}
            {disabled}
          >
            <TextAaIcon aria-hidden="true" />
          </Toggle>
          <Button
            variant="map"
            iconOnly
            aria-label="Reset layers"
            title="Reset layers"
            onclick={reset}
            {disabled}
          >
            <ArrowCounterClockwiseIcon aria-hidden="true" />
          </Button>
        </MapControl>
      </div>
      <figcaption
        class="flex flex-wrap justify-between gap-2 border-t border-border px-3 py-2 text-xs"
      >
        <a
          href="https://www.davidrumsey.com/luna/servlet/detail/RUMSEY~8~1~214142~5501497"
          class="text-inherit underline">David Rumsey Map Collection</a
        >
        <span class="tabular-nums">Opacity {Math.round(opacity * 100)}%</span>
      </figcaption>
    </figure>
  {/snippet}
  {#snippet controls()}
    <PlaygroundSelect
      label="Orientation"
      options={['horizontal', 'vertical']}
      bind:value={orientation}
    />
    <Checkbox bind:checked={disabled}>Disable controls</Checkbox>
  {/snippet}
  {#snippet secondColumn()}
    <PlaygroundSelect
      label="Rounded"
      options={['full', 'rounded']}
      bind:value={rounded}
    />
  {/snippet}
</Playground>
