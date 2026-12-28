<script lang="ts">
  import '../../../css/ui-base.css'
  import '../select/select.css'
  import {
    ComboboxInput as Primitive,
    ComboboxTrigger
  } from '@ui-sdk/svelte/combobox'
  import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon'
  import type { ComponentProps } from 'svelte'
  import { elementRef } from '../element-ref.js'
  import type { WithElementRef } from '../types.js'

  let {
    ref = $bindable(null),
    class: className,
    triggerLabel = 'Show options',
    ...rest
  }: WithElementRef<ComponentProps<typeof Primitive>, HTMLInputElement> & {
    triggerLabel?: string
  } = $props()
</script>

<div class="relative w-full min-w-0">
  <Primitive
    {...rest}
    {@attach elementRef<HTMLInputElement>(
      () => ref,
      (node) => (ref = node)
    )}
    class={[
      'allmaps-ui allmaps-select-trigger cursor-text truncate pe-10',
      className
    ]}
  />
  <ComboboxTrigger
    aria-label={triggerLabel}
    class="absolute inset-y-0 end-0 grid w-10 cursor-pointer place-items-center bg-transparent text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
  >
    <CaretDownIcon size={16} aria-hidden="true" />
  </ComboboxTrigger>
</div>
