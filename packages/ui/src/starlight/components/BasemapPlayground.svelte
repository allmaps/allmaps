<script lang="ts">
  import { onMount } from 'svelte'
  import { Map, NavigationControl, setWorkerUrl } from 'maplibre-gl'
  import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
  import 'maplibre-gl/dist/maplibre-gl.css'
  import {
    addRelief,
    basemapStyle,
    overlayLayerId,
    type BasemapStyle
  } from '@allmaps/basemap'
  import { Button } from '$lib/button.js'
  import { Checkbox } from '$lib/checkbox.js'
  import { SegmentedControl } from '$lib/segmented-control.js'
  import { playgroundUsage } from './playground-usage.js'
  import { formatUsage, historicalMap, locations } from './basemap-example.js'

  const descriptions = {
    light:
      'Light uses muted colors and white roads to keep historical imagery in focus.',
    classic:
      'Classic brings back the original Allmaps palette with turquoise water, cream land and soft greens.',
    survey:
      'Survey highlights building corners, canals and landmarks to help you place control points.',
    overlay:
      'Overlay draws streets and building outlines on white. In Amsterdam, a historical map appears underneath.'
  }

  let container: HTMLDivElement
  let map = $state.raw<Map>()
  let unavailable = $state(false)
  let style = $state<BasemapStyle>('light')
  let labels = $state(true)
  let relief = $state(false)

  onMount(() => {
    try {
      setWorkerUrl(workerUrl)
      const instance = new Map({
        container,
        ...locations.Amsterdam,
        scrollZoom: false,
        maxPitch: 0,
        dragRotate: false,
        attributionControl: { compact: true }
      })
      instance.addControl(new NavigationControl({ showCompass: false }))
      instance.touchZoomRotate.disableRotation()
      instance
        .getCanvas()
        .setAttribute('aria-label', 'Basemap preview. Pan to explore.')
      const resize = new ResizeObserver(() => instance.resize())
      resize.observe(container)
      map = instance
      return () => {
        resize.disconnect()
        instance.remove()
      }
    } catch {
      unavailable = true
    }
  })

  $effect(() => {
    if (!map) return
    const next = basemapStyle({ style, labels })
    if (relief) addRelief(next)
    if (style === 'overlay') {
      next.sources.amsterdam = historicalMap
      const index = next.layers.findIndex(
        (layer) => layer.id === overlayLayerId
      )
      next.layers.splice(index, 0, {
        id: 'historical-map',
        type: 'raster',
        source: 'amsterdam'
      })
    }
    map.setStyle(next)
  })

  $effect(() => {
    playgroundUsage.set(formatUsage(style, labels, relief))
  })
</script>

<div
  class="not-content overflow-hidden rounded-xl border border-border font-allmaps-ui text-foreground"
>
  <div class="flex flex-wrap items-center justify-between gap-2 p-3">
    <div class="max-w-full overflow-x-auto">
      <SegmentedControl
        aria-label="Basemap style"
        items={[
          { value: 'light', label: 'Light' },
          { value: 'classic', label: 'Classic' },
          { value: 'survey', label: 'Survey' },
          { value: 'overlay', label: 'Overlay' }
        ]}
        bind:value={style}
      />
    </div>
    <div class="flex flex-wrap items-center gap-x-4">
      <Checkbox bind:checked={labels}>Labels</Checkbox>
      <Checkbox bind:checked={relief}>Relief</Checkbox>
    </div>
  </div>
  <div class="relative isolate border-y border-border bg-white text-black">
    <div bind:this={container} class="h-80 w-full sm:h-96"></div>
    {#if unavailable}
      <p class="absolute inset-0 grid place-items-center p-6 text-center">
        The interactive map requires WebGL. You can still change the example
        code using the controls.
      </p>
    {/if}
  </div>
  <div class="flex flex-wrap items-center gap-1 px-3 py-2">
    {#each Object.entries(locations) as [name, location] (name)}
      <Button
        variant="ghost"
        onclick={() => map?.jumpTo(location)}
        disabled={!map}>{name}</Button
      >
    {/each}
  </div>
</div>

<p aria-live="polite">{descriptions[style]}</p>
