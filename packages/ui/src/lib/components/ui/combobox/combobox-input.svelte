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
  import type { NamedProps, WithElementRef } from '../types.js'

  let {
    ref = $bindable(null),
    class: className,
    size,
    triggerLabel = 'Show options',
    ...rest
  }: WithElementRef<
    Omit<NamedProps<ComponentProps<typeof Primitive>>, 'size'>,
    HTMLInputElement
  > & {
    [attribute: string]: unknown
    size?: 'default' | 'sm' | number
    triggerLabel?: string
  } = $props()
</script>

<div class="relative w-full min-w-0">
  <Primitive
    {...rest}
    size={typeof size === 'number' ? size : undefined}
    {@attach elementRef<HTMLInputElement>(
      () => ref,
      (node) => (ref = node)
    )}
    class={[
      'allmaps-ui allmaps-select-trigger cursor-text truncate pe-10',
      size === 'sm' &&
        'pointer-fine:h-(--allmaps-ui-control-height-sm) pointer-fine:ps-2 pointer-fine:pe-(--allmaps-ui-control-height-sm) pointer-fine:py-1 pointer-fine:rounded-[5px]',
      className
    ]}
  />
  <ComboboxTrigger
    aria-label={triggerLabel}
    class={[
      'absolute inset-y-0 end-0 grid w-10 cursor-pointer place-items-center bg-transparent text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50',
      size === 'sm' && 'pointer-fine:w-(--allmaps-ui-control-height-sm)'
    ]}
  >
    <CaretDownIcon size={16} aria-hidden="true" />
  </ComboboxTrigger>
</div>
