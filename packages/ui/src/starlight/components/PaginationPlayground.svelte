<script module lang="ts">
  import { svelteExample } from './playground-usage.js'

  export function formatUsage(cursor = false, disabled = false) {
    return svelteExample(
      [
        "import { Pagination } from '@allmaps/ui/pagination'",
        '',
        'let page = $state(0)'
      ],
      `<Pagination
  aria-label="Collection pages"
  bind:page
  ${cursor ? 'count={null}\n  hasNext={page < 12}' : 'count={245}\n  perPage={20}'}${disabled ? '\n  disabled' : ''}
/>`
    )
  }
</script>

<script lang="ts">
  import { Pagination } from '$lib/pagination.js'
  import { Checkbox } from '$lib/checkbox.js'
  import Playground from './Playground.svelte'

  let page = $state(0)
  let cursor = $state(false)
  let disabled = $state(false)
</script>

<Playground usage={formatUsage(cursor, disabled)}>
  {#snippet preview()}
    <Pagination
      aria-label="Collection pages"
      bind:page
      count={cursor ? null : 245}
      perPage={20}
      hasNext={page < 12}
      {disabled}
    />
  {/snippet}
  {#snippet controls()}
    <Checkbox bind:checked={cursor}>Cursor navigation</Checkbox>
    <Checkbox bind:checked={disabled}>Disabled</Checkbox>
  {/snippet}
</Playground>
