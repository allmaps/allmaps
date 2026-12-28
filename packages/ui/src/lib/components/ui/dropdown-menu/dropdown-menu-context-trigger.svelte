<script lang="ts">
  import { MenuContextTrigger } from '@ui-sdk/svelte/menu'
  import type { ComponentProps } from 'svelte'
  import { elementRef } from '../element-ref.js'
  import type { WithElementRef } from '../types.js'

  type Props = ComponentProps<typeof MenuContextTrigger>
  let {
    ref = $bindable(null),
    child,
    disabled,
    onkeydown,
    ontouchend,
    ...restProps
  }: WithElementRef<Props & { child?: Props['render'] }, HTMLElement> = $props()
</script>

<MenuContextTrigger
  {@attach elementRef<HTMLElement>(
    () => ref,
    (node) => (ref = node)
  )}
  render={child}
  {disabled}
  onkeydown={(event) => {
    onkeydown?.(event)
    // Chromium on macOS doesn't dispatch contextmenu for Shift+F10 on nested controls.
    if (
      disabled ||
      event.defaultPrevented ||
      event.repeat ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      !(
        event.key === 'ContextMenu' ||
        (event.shiftKey && event.key === 'F10')
      ) ||
      !(event.target instanceof HTMLElement)
    )
      return
    event.preventDefault()
    const { left, top, width, height } = event.target.getBoundingClientRect()
    event.target.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: left + width / 2,
        clientY: top + height / 2
      })
    )
  }}
  ontouchend={(event) => {
    ontouchend?.(event)
    // A synthetic click on release would dismiss the long-press menu.
    if (event.cancelable && event.currentTarget.hasAttribute('data-open'))
      event.preventDefault()
  }}
  {...restProps}
/>
