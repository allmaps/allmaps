<script lang="ts">
  import * as Combobox from '../../src/lib/combobox.js'

  let {
    status = 'idle',
    size
  }: { size?: 'sm' | number; status?: 'idle' | 'loading' | 'error' } = $props()
  let value = $state<string | null>('west')
  const items = [
    { value: 'west', label: 'West Library', keywords: ['books'] },
    { value: 'east', label: 'East Archive', disabled: true },
    { value: 'north', label: 'North Archive', keywords: ['maps'] }
  ]
</script>

<form>
  <Combobox.Root {items} {status} bind:value name="collection">
    <Combobox.Input
      {size}
      aria-label="Collection"
      triggerLabel="Show collections"
    />
    <Combobox.Content empty="No collections found.">
      {#snippet children(item)}
        {item.label}{#if item.disabled}
          (unavailable){/if}
      {/snippet}
    </Combobox.Content>
  </Combobox.Root>
  <output>{value}</output>
</form>
