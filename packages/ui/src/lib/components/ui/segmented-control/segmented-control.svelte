<script lang="ts" generics="T extends string">
  import '../../../css/ui-base.css'
  import {
    SegmentedControl as Root,
    SegmentedControlIndicator,
    SegmentedControlItem
  } from '@ui-sdk/svelte/segmented-control'
  import type { shades } from '@allmaps/tailwind'
  import type { Snippet } from 'svelte'
  import type { ClassValue } from 'svelte/elements'
  import { cn } from '../utils.js'

  type Color = keyof typeof shades

  type Item = {
    value: T
    label: string
    color?: Color
    disabled?: boolean
  }

  type Props = {
    class?: ClassValue
    name?: string
    disabled?: boolean
    'aria-label': string
    items: readonly Item[]
    children?: Snippet<[Item]>
    value: T
    onValueChange?: (value: T) => void
  }

  let {
    items,
    children: renderItem,
    value = $bindable(),
    onValueChange,
    class: className,
    ...rest
  }: Props = $props()

  const selectedColor = $derived(
    items.find((item) => item.value === value)?.color ?? 'pink'
  )

  function select(next: string | null) {
    const item = items.find((item) => item.value === next)
    if (!item) return
    value = item.value
    onValueChange?.(value)
  }
</script>

<Root
  {...rest}
  bind:value={() => value, select}
  style="--segment-color: var(--allmaps-color-{selectedColor}); background-color: light-dark(#fafafa, #555555)"
  class={cn(
    'allmaps-ui relative isolate inline-grid auto-cols-fr grid-flow-col gap-[3px] rounded-[10px] border border-gray-200 p-[3px] text-sm font-medium text-foreground scheme-light contrast-more:border-foreground',
    '[:root:is(.dark,[data-theme=dark])_&]:scheme-dark [:root:is(.dark,[data-theme=dark])_&]:border-gray-700',
    className
  )}
>
  <SegmentedControlIndicator
    class="pointer-events-none absolute top-(--segmented-control-indicator-top) left-0 -z-10 h-(--segmented-control-indicator-height) w-(--segmented-control-indicator-width) translate-x-(--segmented-control-indicator-left) rounded-[7px] border-0 bg-[color-mix(in_srgb,var(--segment-color)_10%,var(--allmaps-ui-background))] transition-[translate,background-color] duration-[260ms] ease-[ease-in-out] motion-reduce:transition-none data-[activation-direction=none]:transition-none"
  />
  {#each items as item (item.value)}
    <SegmentedControlItem
      value={item.value}
      disabled={item.disabled}
      class={cn(
        'inline-flex h-auto cursor-pointer items-center justify-center rounded-[7px] bg-transparent px-3 py-1.5 text-sm leading-5 font-medium whitespace-nowrap text-inherit',
        'data-unchecked:enabled:hover:bg-gray-100 [:root:is(.dark,[data-theme=dark])_&]:data-unchecked:enabled:hover:bg-gray-700',
        'data-checked:text-(color:--segment-color) contrast-more:data-checked:text-foreground contrast-more:data-checked:underline',
        'focus-visible:outline-2 focus-visible:outline-foreground data-disabled:cursor-default data-disabled:opacity-50'
      )}
    >
      {#if renderItem}
        {@render renderItem(item)}
      {:else}
        {item.label}
      {/if}
    </SegmentedControlItem>
  {/each}
</Root>
