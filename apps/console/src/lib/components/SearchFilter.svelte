<script lang="ts">
  import { Input } from '@allmaps/ui/input'
  import MagnifyingGlassIcon from 'phosphor-svelte/lib/MagnifyingGlassIcon'

  let {
    value,
    placeholder,
    onsearch
  }: {
    value: string
    placeholder: string
    onsearch: (value: string) => void
  } = $props()

  let composing = false
</script>

<div class="relative min-w-0 flex-1 md:max-w-sm">
  <MagnifyingGlassIcon
    size={18}
    aria-hidden="true"
    class="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-gray-600"
  />
  <Input
    type="search"
    aria-label={placeholder}
    {placeholder}
    class="ps-10"
    {value}
    oncompositionstart={() => (composing = true)}
    oncompositionend={(event) => {
      composing = false
      onsearch(event.currentTarget.value)
    }}
    onValueChange={(next) => {
      if (!composing) onsearch(next)
    }}
  />
</div>
