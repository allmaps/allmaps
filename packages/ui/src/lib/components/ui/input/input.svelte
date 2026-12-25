<script lang="ts">
  import '../../../css/ui-base.css'
  import { Input as Primitive } from '@ui-sdk/svelte/input'
  import type { ComponentProps } from 'svelte'
  import { elementRef } from '../element-ref.js'
  import type { WithElementRef } from '../types.js'
  import { cn } from '../utils.js'

  type Props = WithElementRef<
    ComponentProps<typeof Primitive>,
    HTMLInputElement
  >

  let {
    value = $bindable(),
    ref = $bindable(null),
    class: className,
    ...rest
  }: Props = $props()
</script>

<Primitive
  {...rest}
  bind:value
  {@attach elementRef<HTMLInputElement>(
    () => ref,
    (node) => (ref = node)
  )}
  class={cn(
    'allmaps-ui h-(--allmaps-ui-control-height) w-full min-w-0 rounded-ui border border-input bg-background px-3 py-2 text-foreground placeholder:text-muted-foreground',
    'transition-colors motion-reduce:transition-none enabled:hover:border-muted-foreground',
    'focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 focus-visible:outline-none',
    'aria-invalid:border-destructive aria-invalid:ring-destructive/20 disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-11',
    className
  )}
/>
