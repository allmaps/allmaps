<script module lang="ts">
  import { svelteExample } from './playground-usage.js'

  export function formatUsage(disabled = false, readOnly = false) {
    return svelteExample(
      [
        "import { Input } from '@allmaps/ui/input'",
        '',
        "let title = $state('Amsterdam')"
      ],
      `<label class="grid gap-2">
  Map title
  <Input bind:value={title} placeholder="Enter a title"${disabled ? ' disabled' : ''}${readOnly ? ' readOnly' : ''} />
</label>`
    )
  }
</script>

<script lang="ts">
  import { Input } from '$lib/input.js'
  import { Checkbox } from '$lib/checkbox.js'
  import Playground from './Playground.svelte'

  let title = $state('Amsterdam')
  let disabled = $state(false)
  let readOnly = $state(false)
</script>

<Playground usage={formatUsage(disabled, readOnly)}>
  {#snippet preview()}
    <label class="grid w-full max-w-sm gap-2">
      Map title
      <Input
        bind:value={title}
        placeholder="Enter a title"
        {disabled}
        {readOnly}
      />
    </label>
  {/snippet}
  {#snippet controls()}
    <Checkbox bind:checked={disabled}>Disabled</Checkbox>
    <Checkbox bind:checked={readOnly}>Read only</Checkbox>
  {/snippet}
</Playground>
