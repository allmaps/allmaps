<script module lang="ts">
  import { svelteExample } from './playground-usage.js'

  export function formatUsage(withMap = true) {
    return svelteExample(
      [
        "import { LocateUser, LocationState } from '@allmaps/ui/location'",
        "import { MapControl } from '@allmaps/ui/map-control'",
        ...(withMap
          ? [
              "import { UserLocation } from '@allmaps/ui/maplibre'",
              "import type { Map } from 'maplibre-gl'",
              '',
              'let { map }: { map: Map } = $props()'
            ]
          : ['']),
        'const location = new LocationState()'
      ],
      `<MapControl label="My location">
  <LocateUser {location} />
</MapControl>

${
  withMap
    ? '<UserLocation {map} {location} />'
    : `{#if location.position}
  {location.position.coords.latitude}, {location.position.coords.longitude}
{/if}`
}`
    )
  }
</script>

<script lang="ts">
  import { Button } from '$lib/button.js'
  import { Checkbox } from '$lib/checkbox.js'
  import { LocateUser, LocationState } from '$lib/location.js'
  import { MapControl } from '$lib/map-control.js'
  import { UserLocation } from '$lib/maplibre.js'
  import { basemapStyle } from '@allmaps/basemap'
  import { Map, setWorkerUrl } from 'maplibre-gl'
  import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
  import 'maplibre-gl/dist/maplibre-gl.css'
  import Playground from './Playground.svelte'

  const coords = {
    longitude: 4.9005,
    latitude: 52.3725,
    accuracy: 10,
    altitude: null,
    altitudeAccuracy: null,
    heading: null,
    speed: null,
    toJSON() {
      return { ...this }
    }
  }
  function simulate(success: PositionCallback) {
    return window.setTimeout(() => {
      success({
        coords,
        timestamp: Date.now(),
        toJSON() {
          return { ...this }
        }
      })
    }, 350)
  }
  const location = new LocationState({
    watchPosition: simulate,
    clearWatch: (id) => window.clearTimeout(id)
  })
  let withMap = $state(true)
  let map = $state.raw<Map>()
  let mapUnavailable = $state(false)

  function attachMap(container: HTMLElement) {
    try {
      setWorkerUrl(workerUrl)
      const instance = new Map({
        container,
        style: basemapStyle(),
        center: [4.895, 52.37],
        zoom: 13,
        attributionControl: { compact: true },
        scrollZoom: false
      })
      instance
        .getCanvas()
        .setAttribute('aria-label', 'Amsterdam. Pan to browse the map.')
      map = instance
      return () => {
        map = undefined
        instance.remove()
      }
    } catch {
      mapUnavailable = true
      withMap = false
    }
  }

  function browse() {
    if (map) map.panBy([70, 0])
    else location.browse()
  }
</script>

<Playground usage={formatUsage(withMap)}>
  {#snippet preview()}
    <div
      class="w-full max-w-md overflow-hidden rounded-lg border border-border bg-white text-black"
    >
      <div class="relative">
        {#if withMap}
          <div class="h-64 w-full" {@attach attachMap}></div>
          <UserLocation {map} {location} />
        {:else}
          <div
            class="grid h-36 place-items-center bg-gray-100 pt-10 text-sm tabular-nums"
          >
            {#if location.position}
              {coords.latitude}° N, {coords.longitude}° E
            {:else}
              No position
            {/if}
          </div>
        {/if}
        <MapControl label="My location" class="absolute top-3 right-3">
          <LocateUser {location} />
        </MapControl>
      </div>
      <div
        class="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2 text-sm"
      >
        <span>Simulated location</span>
        <span aria-live="polite" class="font-bold">
          {location.pending
            ? 'Locating…'
            : { off: 'Off', following: 'Following', browsing: 'Browsing' }[
                location.mode
              ]}
        </span>
      </div>
    </div>
  {/snippet}
  {#snippet controls()}
    <Checkbox bind:checked={withMap} disabled={mapUnavailable}
      >Show MapLibre map</Checkbox
    >
    {#if mapUnavailable}
      <span class="text-sm"
        >MapLibre is unavailable. Try the controls without a map.</span
      >
    {/if}
  {/snippet}
  {#snippet secondColumn()}
    <Button
      disabled={location.mode !== 'following' || location.pending}
      onclick={browse}
    >
      {withMap ? 'Pan east' : 'Start browsing'}
    </Button>
  {/snippet}
</Playground>
