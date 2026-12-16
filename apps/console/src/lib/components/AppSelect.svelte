<script lang="ts" generics="T extends string">
  import * as Select from '@allmaps/ui/select'

  import type { Snippet } from 'svelte'

  let {
    value = $bindable(),
    items,
    itemContent,
    itemSuffix,
    name,
    disabled = false,
    id,
    'aria-label': ariaLabel,
    onchange,
    class: className
  }: {
    value: T
    items: readonly { value: T; label: string; shortLabel?: string }[]
    itemContent?: Snippet<[T, string]>
    itemSuffix?: Snippet<[T]>
    name?: string
    disabled?: boolean
    id?: string
    'aria-label'?: string
    onchange?: (value: T) => void
    class?: string
  } = $props()

  const selected = $derived(items.find((item) => item.value === value))

  function select(next: string) {
    const item = items.find((item) => item.value === next)
    if (!item) return
    value = item.value
    onchange?.(value)
  }
</script>

<Select.Root
  type="single"
  {items}
  {value}
  {name}
  {disabled}
  onValueChange={select}
>
  <Select.Trigger
    {id}
    aria-label={ariaLabel}
    class={selected?.shortLabel ? '@container ' + (className ?? '') : className}
  >
    {#if selected && itemContent}
      <Select.Value
        >{@render itemContent(selected.value, selected.label)}</Select.Value
      >
    {:else if selected?.shortLabel}
      <Select.Value title={selected.label}>
        <span class="@min-[11.75rem]:hidden">{selected.shortLabel}</span>
        <span class="@max-[11.75rem]:hidden">{selected.label}</span>
      </Select.Value>
    {:else}
      <Select.Value />
    {/if}
  </Select.Trigger>
  <Select.Content>
    {#each items as item (item.value)}
      <Select.Item
        value={item.value}
        label={item.label}
        class={itemSuffix ? '[&>.allmaps-select-item-text]:flex-1' : undefined}
      >
        <span
          class={itemSuffix
            ? 'flex items-center justify-between gap-2'
            : undefined}
        >
          {#if itemContent}
            {@render itemContent(item.value, item.label)}
          {:else}
            {item.label}
          {/if}
          {@render itemSuffix?.(item.value)}
        </span>
      </Select.Item>
    {/each}
  </Select.Content>
</Select.Root>
