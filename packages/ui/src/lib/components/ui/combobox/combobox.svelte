<script lang="ts">
  import { Combobox as Primitive } from '@ui-sdk/svelte/combobox'
  import type { ComponentProps } from 'svelte'
  import type { Option } from './types.js'

  let {
    value = $bindable(null),
    open = $bindable(false),
    items,
    autoHighlight = true,
    ...rest
  }: Omit<
    ComponentProps<typeof Primitive<string, false>>,
    'items' | 'emptyItems' | 'multiple' | 'defaultValue' | 'defaultOpen'
  > & {
    items: Option[]
  } = $props()
</script>

<Primitive {...rest} {items} {autoHighlight} bind:value bind:open />
