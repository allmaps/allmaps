<script module lang="ts">
  import { svelteExample } from './playground-usage.js'

  const exampleError = 'That code has expired. Request a new one.'

  export function formatUsage(disabled = false, invalid = false) {
    return svelteExample(
      [
        "import { OTPInput } from '@allmaps/ui/otp-input'",
        '',
        "let code = $state('')"
      ],
      `<OTPInput name="code" bind:value={code} required${disabled ? ' disabled' : ''}${invalid ? ` error="${exampleError}"` : ''} />`
    )
  }
</script>

<script lang="ts">
  import { Checkbox } from '$lib/checkbox.js'
  import { OTPInput } from '$lib/otp-input.js'
  import Playground from './Playground.svelte'

  let code = $state('')
  let disabled = $state(false)
  let invalid = $state(false)
</script>

<Playground usage={formatUsage(disabled, invalid)}>
  {#snippet preview()}
    <div class="w-full max-w-xs">
      <OTPInput
        name="code"
        bind:value={code}
        required
        {disabled}
        error={invalid ? exampleError : undefined}
        onValueChange={() => (invalid = false)}
      >
        {#snippet description()}
          Type six digits or paste <code>123-456</code>.
        {/snippet}
      </OTPInput>
    </div>
  {/snippet}
  {#snippet controls()}
    <Checkbox bind:checked={disabled}>Disabled</Checkbox>
    <Checkbox bind:checked={invalid}>Show an error</Checkbox>
  {/snippet}
</Playground>
