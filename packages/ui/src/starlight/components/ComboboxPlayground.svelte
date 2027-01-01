<script module lang="ts">
  import { svelteExample } from './playground-usage.js'

  const items = [
    { value: 'library', label: 'City Library', keywords: ['books'] },
    { value: 'archive', label: 'Map Archive' },
    { value: 'museum', label: 'Maritime Museum', disabled: true }
  ]

  export function formatUsage(disabled = false, size = 'default') {
    return svelteExample(
      [
        "import * as Combobox from '@allmaps/ui/combobox'",
        '',
        "let value = $state<string | null>('library')",
        ...('const items = ' + JSON.stringify(items, null, 2)).split('\n')
      ],
      `<Combobox.Root {items} bind:value${disabled ? ' disabled' : ''}>
  <Combobox.Input${size === 'sm' ? '\n    size="sm"' : ''}
    aria-label="Institution"
    triggerLabel="Show institutions"
    placeholder="Search institutions"
  />
  <Combobox.Content empty="No matching institutions." />
</Combobox.Root>`
    )
  }
</script>

<script lang="ts">
  import * as Combobox from '$lib/combobox.js'
  import { Checkbox } from '$lib/checkbox.js'
  import PlaygroundSelect from './PlaygroundSelect.svelte'
  import Playground from './Playground.svelte'

  let value = $state<string | null>('library')
  let size = $state<'default' | 'sm'>('default')
  let disabled = $state(false)
</script>

<Playground usage={formatUsage(disabled, size)}>
  {#snippet preview()}
    <div class="w-full max-w-xs">
      <Combobox.Root {items} bind:value {disabled}>
        <Combobox.Input
          {size}
          aria-label="Institution"
          triggerLabel="Show institutions"
          placeholder="Search institutions"
        />
        <Combobox.Content empty="No matching institutions." />
      </Combobox.Root>
    </div>
  {/snippet}
  {#snippet controls()}
    <PlaygroundSelect
      label="Size"
      options={['default', 'sm']}
      bind:value={size}
    />
  {/snippet}
  {#snippet secondColumn()}
    <Checkbox bind:checked={disabled}>Disabled</Checkbox>
  {/snippet}
</Playground>
