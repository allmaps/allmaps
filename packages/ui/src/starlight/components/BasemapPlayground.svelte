<script lang="ts">
  import { onMount } from 'svelte'
  import { Map, setWorkerUrl } from 'maplibre-gl'
  import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
  import 'maplibre-gl/dist/maplibre-gl.css'
  import {
    addRelief,
    basemapStyle,
    overlayLayerId,
    type BasemapStyle
  } from '@allmaps/basemap'
  import MinusIcon from 'phosphor-svelte/lib/MinusIcon'
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon'
  import { Button } from '$lib/button.js'
  import { Checkbox } from '$lib/checkbox.js'
  import { MapControl } from '$lib/map-control.js'
  import { SegmentedControl } from '$lib/segmented-control.js'
  import { playgroundUsage } from './playground-usage.js'
  import {
    formatUsage,
    historicalMap,
    locations,
    type View
  } from './basemap-example.js'

  let container: HTMLDivElement
  let map = $state.raw<Map>()
  let unavailable = $state(false)
  let style = $state<BasemapStyle>('light')
  let labels = $state(true)
  let relief = $state(false)
  let historical = $state(true)
  let view = $state.raw<View>(locations.Amsterdam)
  let inAmsterdam = $state(true)
  const showHistory = $derived(style === 'overlay' && inAmsterdam && historical)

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
      instance.touchZoomRotate.disableRotation()
      instance
        .getCanvas()
        .setAttribute('aria-label', 'Basemap preview. Pan to explore.')
      instance.on('moveend', () => {
        inAmsterdam = instance.getBounds().intersects(historicalMap.bounds)
        const { lng, lat } = instance.getCenter()
        view = {
          center: [Number(lng.toFixed(6)), Number(lat.toFixed(6))],
          zoom: Number(instance.getZoom().toFixed(2))
        }
      })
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
    if (showHistory) {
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
    playgroundUsage.set(formatUsage(style, labels, relief, showHistory, view))
  })
</script>

<div
  class="not-content overflow-hidden rounded-xl border border-border font-allmaps-ui text-foreground"
>
  <div class="flex flex-wrap items-center justify-between gap-2 p-3">
    <SegmentedControl
      aria-label="Basemap style"
      class="[&_[data-checked]]:font-bold [&_[data-checked]]:text-foreground"
      items={[
        { value: 'light', label: 'Light' },
        { value: 'survey', label: 'Survey' },
        { value: 'overlay', label: 'Overlay' }
      ]}
      bind:value={style}
    />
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
    {:else}
      <MapControl
        label="Map zoom"
        orientation="vertical"
        class="absolute top-3 right-3"
      >
        <Button
          variant="map"
          iconOnly
          aria-label="Zoom in"
          onclick={() => map?.zoomIn()}
        >
          <PlusIcon aria-hidden="true" />
        </Button>
        <Button
          variant="map"
          iconOnly
          aria-label="Zoom out"
          onclick={() => map?.zoomOut()}
        >
          <MinusIcon aria-hidden="true" />
        </Button>
      </MapControl>
    {/if}
  </div>
  <div
    class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm"
  >
    <div class="flex flex-wrap items-center gap-1">
      {#each Object.entries(locations) as [name, location] (name)}
        <Button
          variant="ghost"
          class="px-2"
          onclick={() => map?.jumpTo(location)}
          disabled={!map}>{name}</Button
        >
      {/each}
    </div>
    {#if style === 'overlay' && inAmsterdam}
      <Checkbox bind:checked={historical}>Historical Amsterdam</Checkbox>
    {:else}
      <span class="tabular-nums">Zoom {view.zoom.toFixed(1)}</span>
    {/if}
  </div>
</div>
