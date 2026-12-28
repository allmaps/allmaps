<script lang="ts">
  import '../../../css/ui-base.css'
  import type { shades } from '@allmaps/tailwind'
  import { untrack, type Snippet } from 'svelte'
  import { bindDrag } from '@ui-sdk/core'
  import {
    Slider,
    SliderControl,
    SliderIndicator,
    SliderThumb,
    SliderTrack,
    SliderValue
  } from '@ui-sdk/svelte/slider'

  let {
    label,
    thumbLabels,
    min,
    max,
    step = 1,
    largeStep,
    minStepsBetweenThumbs = 0,
    draggableRange = false,
    disabled = false,
    stacked = false,
    format,
    trackColor,
    track,
    valueLabel,
    scale,
    onDragChange,
    value = $bindable()
  }: {
    label: string
    thumbLabels: [string, string]
    min: number
    max: number
    step?: number
    largeStep?: number
    minStepsBetweenThumbs?: number
    draggableRange?: boolean
    disabled?: boolean
    stacked?: boolean
    format?: Intl.NumberFormatOptions
    /** Allmaps color for the selected part of the default track. */
    trackColor?: keyof typeof shades
    /** Draw the rail and selection behind the two thumbs. */
    track?: Snippet
    valueLabel?: Snippet
    /** Map values to fractions of the track and back to valid step values. */
    scale?: {
      position: (value: number) => number
      valueAt: (fraction: number) => number
    }
    onDragChange?: (dragging: boolean) => void
    value: [number, number]
  } = $props()

  const canMoveRange = $derived(
    draggableRange && !disabled && (value[0] > min || value[1] < max)
  )
  const position = (n: number) =>
    scale ? scale.position(n) : (n - min) / (max - min || 1)
  const startPosition = $derived(position(value[0]) * 100)
  const endPosition = $derived(position(value[1]) * 100)

  function notifyThumbDrag() {
    untrack(() => onDragChange?.(true))
    return () => onDragChange?.(false)
  }

  // Keep the SDK's keyboard handling and linear thumb drags. A custom scale
  // needs pointer distances translated back to values before applying steps.
  function dragSelection(element: HTMLElement) {
    let stop: (() => void) | undefined
    function start(event: PointerEvent) {
      if (
        !event.isPrimary ||
        event.button !== 0 ||
        disabled ||
        element.hasAttribute('data-disabled')
      )
        return
      const rail = element.querySelector('[data-slot="slider-track"]')
      if (!rail) return
      const { left, right, width } = rail.getBoundingClientRect()
      if (!width) return
      const rtl = getComputedStyle(element).direction === 'rtl'
      const fraction = (x: number) => (rtl ? right - x : x - left) / width
      const initial: [number, number] = [...value]
      const [lower, upper] = initial
      const a = position(lower)
      const b = position(upper)
      const origin = fraction(event.clientX)
      const nearest = Math.abs(origin - a) < Math.abs(origin - b) ? 0 : 1
      const handle = nearest ? b : a
      const distance = Math.abs(handle - origin)
      const radius = event.pointerType === 'touch' ? 18 : 10
      const moving =
        canMoveRange &&
        origin > a &&
        origin < b &&
        distance > Math.min(radius / width, (b - a) / 3)
      if (!moving && !scale) return

      event.preventDefault()
      event.stopPropagation()
      const offset = distance * width <= radius ? handle - origin : 0
      function move(x: number) {
        const pos = Math.min(1, Math.max(0, fraction(x)))
        if (moving) {
          const delta = scale
            ? scale.valueAt(pos) - scale.valueAt(origin)
            : Math.round(((pos - origin) * (max - min)) / step) * step
          const shift = Math.max(min - lower, Math.min(max - upper, delta))
          if (lower + shift !== value[0]) value = [lower + shift, upper + shift]
        } else if (scale) {
          const next = scale.valueAt(Math.max(0, Math.min(1, pos + offset)))
          const gap = minStepsBetweenThumbs * step
          value =
            nearest === 0
              ? [Math.min(next, upper - gap), upper]
              : [lower, Math.max(next, lower + gap)]
        }
      }
      stop?.()
      onDragChange?.(true)
      if (!moving) {
        element
          .querySelectorAll<HTMLInputElement>('input[type="range"]')
          [nearest]?.focus({ preventScroll: true })
        if (distance * width > radius) move(event.clientX)
      }
      stop = bindDrag(element, event, {
        cancelOnEscape: true,
        onMove: ({ x }) => move(x),
        onEnd: (_, canceled) => {
          if (canceled) value = initial
          onDragChange?.(false)
        }
      })
    }
    element.addEventListener('pointerdown', start, true)
    return () => {
      element.removeEventListener('pointerdown', start, true)
      stop?.()
    }
  }

  const indicatorStyle = $derived(
    !track && trackColor
      ? `background-color: var(--allmaps-color-${trackColor})`
      : undefined
  )

  const indicatorClass = $derived([
    track ? 'inset-y-1' : 'h-full rounded-full bg-foreground',
    canMoveRange && 'cursor-grab active:cursor-grabbing',
    !track &&
      canMoveRange &&
      'after:pointer-events-auto after:absolute after:inset-x-0 after:-inset-y-3'
  ])

  const thumbClass =
    'size-5 rounded-full before:absolute before:inset-0.5 before:rounded-full before:border-[1.5px] before:border-foreground before:bg-white motion-safe:before:transition-transform not-data-disabled:hover:before:scale-110 has-focus-visible:z-10 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring'
</script>

<Slider
  aria-label={label}
  {min}
  {max}
  {step}
  {largeStep}
  {minStepsBetweenThumbs}
  {format}
  {disabled}
  {value}
  onValueChange={(next) => {
    if (Array.isArray(next)) value = [next[0], next[1]]
  }}
  class={[
    'min-w-0 flex-1 items-center gap-x-1.5 whitespace-nowrap text-sm text-foreground data-disabled:opacity-50',
    stacked ? 'grid grid-cols-[1fr_auto]' : 'flex'
  ]}
>
  <span class={['font-medium', !stacked && 'max-[24rem]:sr-only']}>{label}</span
  >
  <SliderControl
    {@attach (scale || draggableRange) && !disabled ? dragSelection : undefined}
    class={[
      'flex h-9 min-w-0 flex-1 touch-none cursor-pointer items-center px-2.5 pointer-coarse:h-11',
      stacked && 'col-span-2 row-start-2'
    ]}
  >
    {#snippet children({ dragging })}
      {@const dragListener = dragging ? notifyThumbDrag : undefined}
      <SliderTrack
        class={[
          'relative w-full',
          track ? 'h-full' : 'h-1 rounded-full bg-gray-300'
        ]}
        {@attach dragListener}
      >
        {@render track?.()}
        {#if scale}
          <div
            aria-hidden="true"
            data-slot="slider-indicator"
            class={['absolute', indicatorClass]}
            style={indicatorStyle}
            style:inset-inline-start={startPosition + '%'}
            style:width={endPosition - startPosition + '%'}
          ></div>
        {:else}
          <SliderIndicator class={indicatorClass} style={indicatorStyle} />
        {/if}
        {#each thumbLabels as thumbLabel, i (thumbLabel)}
          <SliderThumb
            index={i}
            aria-label={thumbLabel}
            class={[thumbClass, scale && 'cursor-ew-resize']}
          >
            {#snippet render({ props, state, children })}
              {@const percent = i === 0 ? startPosition : endPosition}
              <div
                {...props}
                style:inset-inline={`calc(${percent}% - 50%) calc(50% - ${percent}%)`}
              >
                {@render children?.(state)}
              </div>
            {/snippet}
          </SliderThumb>
        {/each}
      </SliderTrack>
    {/snippet}
  </SliderControl>
  {#if valueLabel}
    {@render valueLabel()}
  {:else}
    <SliderValue class="tabular-nums" />
  {/if}
</Slider>
