<script module lang="ts">
  import { svelteExample } from './playground-usage.js'

  const counts = [
    2, 4, 3, 5, 6, 9, 5, 8, 11, 16, 10, 8, 13, 19, 24, 21, 12, 16, 11, 8, 5, 7,
    3, 2, 4
  ]

  export function formatUsage({
    histogram = false,
    draggableRange = true,
    stacked = true,
    disabled = false,
    trackColor = 'darkblue'
  } = {}) {
    const props = [
      !histogram && `trackColor="${trackColor}"`,
      draggableRange && 'draggableRange',
      stacked && 'stacked',
      disabled && 'disabled',
      'bind:value={years}'
    ].filter(Boolean)
    const slider = `<RangeSlider
  label="Year"
  thumbLabels={['Start year', 'End year']}
  min={1900}
  max={2000}
  format={{ useGrouping: false }}
  ${props.join('\n  ')}`
    return svelteExample(
      [
        "import { RangeSlider } from '@allmaps/ui/range-slider'",
        '',
        'let years = $state<[number, number]>([1920, 1980])',
        ...(histogram ? [`const counts = [${counts.join(', ')}]`] : [])
      ],
      histogram
        ? `${slider}
>
  {#snippet track()}
    <div aria-hidden="true" class="pointer-events-none flex h-full items-center gap-px">
      {#each counts as count, i (i)}
        {@const year = 1900 + (i + 0.5) * 100 / counts.length}
        <span
          class="flex-1 rounded-sm bg-gray-300"
          style:height={count + 'px'}
          style:background-color={year >= years[0] && year <= years[1]
            ? 'var(--allmaps-color-${trackColor})' : undefined}
        ></span>
      {/each}
    </div>
  {/snippet}
</RangeSlider>`
        : `${slider}
/>`
    )
  }
</script>

<script lang="ts">
  import { Checkbox } from '$lib/checkbox.js'
  import { RangeSlider } from '$lib/range-slider.js'
  import type { shades } from '@allmaps/tailwind'
  import Playground from './Playground.svelte'
  import PlaygroundColorSelect from './PlaygroundColorSelect.svelte'

  let years = $state<[number, number]>([1920, 1980])
  let trackColor = $state<keyof typeof shades>('darkblue')
  let histogram = $state(false)
  let draggableRange = $state(true)
  let stacked = $state(true)
  let disabled = $state(false)
</script>

{#snippet bars()}
  <div
    aria-hidden="true"
    class="pointer-events-none flex h-full items-center gap-px"
  >
    {#each counts as count, i (i)}
      {@const year = 1900 + ((i + 0.5) * 100) / counts.length}
      <span
        class="flex-1 rounded-sm bg-gray-300"
        style:height={count + 'px'}
        style:background-color={year >= years[0] && year <= years[1]
          ? `var(--allmaps-color-${trackColor})`
          : undefined}
      ></span>
    {/each}
  </div>
{/snippet}

<Playground
  usage={formatUsage({
    histogram,
    draggableRange,
    stacked,
    disabled,
    trackColor
  })}
>
  {#snippet preview()}
    <div class="w-full max-w-md">
      <RangeSlider
        label="Year"
        thumbLabels={['Start year', 'End year']}
        min={1900}
        max={2000}
        format={{ useGrouping: false }}
        {trackColor}
        track={histogram ? bars : undefined}
        {draggableRange}
        {stacked}
        {disabled}
        bind:value={years}
      />
    </div>
  {/snippet}
  {#snippet controls()}
    <PlaygroundColorSelect label="Track color" bind:value={trackColor} />
    <Checkbox bind:checked={histogram}>Custom histogram track</Checkbox>
  {/snippet}
  {#snippet secondColumn()}
    <Checkbox bind:checked={draggableRange}>Drag selected range</Checkbox>
    <Checkbox bind:checked={stacked}
      >Stack label and values above track</Checkbox
    >
    <Checkbox bind:checked={disabled}>Disabled</Checkbox>
  {/snippet}
</Playground>
