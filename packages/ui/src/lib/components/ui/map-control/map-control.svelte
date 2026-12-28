<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Rounded } from '../types.js'
  import { cn } from '../utils.js'

  let {
    children,
    label,
    orientation = 'horizontal',
    rounded = 'full',
    class: className
  }: {
    children: Snippet
    label?: string
    orientation?: 'horizontal' | 'vertical'
    rounded?: Rounded
    class?: string
  } = $props()
</script>

<div
  role={label ? 'group' : undefined}
  aria-label={label}
  class={cn(
    'pointer-events-auto inline-flex items-center gap-0.5 p-0.5 border-[0.5px] border-gray-100 bg-white shadow-md',
    orientation === 'vertical' ? 'flex-col' : 'flex-row',
    rounded === 'full' ? 'rounded-full' : 'rounded-md',
    className
  )}
>
  {@render children()}
</div>
