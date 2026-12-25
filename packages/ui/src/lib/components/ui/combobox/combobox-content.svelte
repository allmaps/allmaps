<script lang="ts">
  import '../../../css/ui-base.css'
  import '../select/select.css'
  import {
    ComboboxContent as Primitive,
    ComboboxEmpty,
    ComboboxList,
    ComboboxStatus
  } from '@ui-sdk/svelte/combobox'
  import type { ComponentProps, Snippet } from 'svelte'
  import Item from './combobox-item.svelte'
  import type { Option } from './types.js'
  import type { NamedProps } from '../types.js'

  let {
    class: className,
    sideOffset = 4,
    align = 'start',
    empty = 'No results found.',
    loading = 'Loading…',
    error = 'Could not load options.',
    children: renderItem,
    ...rest
  }: Omit<
    NamedProps<ComponentProps<typeof Primitive>>,
    'children' | 'render'
  > & {
    empty?: string
    loading?: string
    error?: string
    children?: Snippet<[Option]>
  } = $props()
</script>

<Primitive
  {...rest}
  {sideOffset}
  {align}
  class={['allmaps-ui allmaps-select-content', className]}
>
  {#snippet children(state)}
    {#if state.status === 'loading' || state.status === 'error'}
      <ComboboxStatus class="px-2 py-2 text-sm text-muted-foreground">
        {state.status === 'loading' ? loading : error}
      </ComboboxStatus>
    {:else}
      <ComboboxEmpty>
        <div class="px-2 py-2 text-sm text-muted-foreground">{empty}</div>
      </ComboboxEmpty>
    {/if}
    <ComboboxList>
      {#snippet children(list)}
        {#each list.items as Option[] as item (item.value)}
          <Item {...item}>
            {#if renderItem}
              {@render renderItem(item)}
            {:else}
              {item.label}
            {/if}
          </Item>
        {/each}
      {/snippet}
    </ComboboxList>
  {/snippet}
</Primitive>
