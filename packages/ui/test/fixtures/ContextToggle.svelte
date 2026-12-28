<script lang="ts">
  import * as Menu from '../../src/lib/dropdown-menu.js'
  import { Toggle } from '../../src/lib/toggle.js'

  let { disabled = false }: { disabled?: boolean } = $props()
  let selected = $state(false)
</script>

<Menu.Root>
  <Menu.ContextTrigger aria-label="Map actions" {disabled}>
    <Toggle id="preview-toggle" aria-label="Show map" bind:pressed={selected}
      >Map</Toggle
    >
  </Menu.ContextTrigger>
  <Menu.Content finalFocus="#preview-toggle" aria-label="Map actions">
    <Menu.Item onSelect={() => (selected = !selected)}>
      {selected ? 'Hide from map' : 'Show on map'}
    </Menu.Item>
  </Menu.Content>
</Menu.Root>
