<script lang="ts">
  import {
    ComboboxItem as Primitive,
    ComboboxItemIndicator
  } from '@ui-sdk/svelte/combobox'
  import CheckIcon from 'phosphor-svelte/lib/CheckIcon'
  import type { Snippet } from 'svelte'
  import type { Option } from './types.js'

  let {
    children,
    value,
    label,
    disabled,
    keywords
  }: Option & { children: Snippet } = $props()
</script>

<Primitive
  {value}
  {label}
  {disabled}
  {keywords}
  class="allmaps-ui allmaps-select-item"
>
  <span class="flex min-w-0 flex-1 items-center gap-2 wrap-anywhere">
    {@render children()}
  </span>
  <ComboboxItemIndicator class="allmaps-select-item-indicator">
    <CheckIcon size={16} weight="bold" aria-hidden="true" />
  </ComboboxItemIndicator>
</Primitive>
