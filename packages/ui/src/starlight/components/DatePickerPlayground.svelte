<script module lang="ts">
  import { svelteExample } from './playground-usage.js'

  const initialDate = '2026-11-25'
  export function formatUsage(
    from = initialDate,
    locale = 'en-GB',
    disabled = false,
    readOnly = false
  ) {
    return svelteExample(
      [
        "import { DatePicker } from '@allmaps/ui/date-picker'",
        '',
        `let from = $state('${from}')`
      ],
      `<label for="from">From</label>
<DatePicker
  id="from"
  name="from"
  locale="${locale}"
  timeZone="UTC"${disabled ? '\n  disabled' : ''}${readOnly ? '\n  readOnly' : ''}
  bind:value={from}
/>`
    )
  }
</script>

<script lang="ts">
  import { Checkbox } from '$lib/checkbox.js'
  import { DatePicker } from '$lib/date-picker.js'
  import Playground from './Playground.svelte'
  import PlaygroundSelect from './PlaygroundSelect.svelte'

  const id = $props.id()
  let from = $state(initialDate)
  let locale = $state('en-GB')
  let disabled = $state(false)
  let readOnly = $state(false)
</script>

<Playground usage={formatUsage(from, locale, disabled, readOnly)}>
  {#snippet preview()}
    <div class="grid w-56 max-w-full gap-1 text-sm">
      <label for={id}>From</label>
      <DatePicker
        {id}
        name="from"
        {locale}
        timeZone="UTC"
        {disabled}
        {readOnly}
        bind:value={from}
      />
    </div>
  {/snippet}
  {#snippet controls()}
    <PlaygroundSelect
      label="Locale"
      options={['en-GB', 'en-US', 'nl-NL']}
      bind:value={locale}
    />
    <Checkbox bind:checked={disabled}>Disabled</Checkbox>
    <Checkbox bind:checked={readOnly}>Read only</Checkbox>
  {/snippet}
</Playground>
