<script lang="ts">
  import { MapTrifold as MapIcon } from 'phosphor-svelte'
  import { Loading } from '@allmaps/ui'

  import { getNearbyMapsStatus } from '$lib/shared/geolocation.js'
  import { getErrorState } from '$lib/state/error.svelte.js'
  import { getMapsState } from '$lib/state/maps.svelte.js'
  import { getSensorsState } from '$lib/state/sensors.svelte.js'
  import GeolocationError from './GeolocationError.svelte'

  const sensorsState = getSensorsState()
  const errorState = getErrorState()
  const mapsState = getMapsState()
  const error = $derived(errorState.geolocationPositionError)
  const status = $derived(
    getNearbyMapsStatus(!!sensorsState.position, error, mapsState)
  )

  let slow = $state(false)

  $effect(() => {
    if (status !== 'locating') return

    slow = false
    const timer = window.setTimeout(() => {
      slow = true
    }, 5000)

    return () => window.clearTimeout(timer)
  })
</script>

<div class="flex min-h-full items-center justify-center px-4 py-6">
  <div
    class="flex w-full max-w-[21rem] flex-col items-center gap-2 rounded-xl bg-white p-5 text-center text-black shadow-md"
    aria-live="polite"
    aria-atomic="true"
  >
    {#if status === 'error' && error}
      <GeolocationError {error} />
    {:else if status === 'empty'}
      <div
        class="flex size-12 items-center justify-center rounded-full bg-blue-100 text-blue-800"
        aria-hidden="true"
      >
        <MapIcon size="28" />
      </div>
      <h3 class="text-xl font-bold">No maps found nearby</h3>
      <p class="text-gray-700">
        You can add a historic map of this area with
        <a class="underline" href="https://editor.allmaps.org/"
          >Allmaps Editor</a
        >.
      </p>
    {:else}
      <div aria-hidden="true"><Loading /></div>
      {#if status === 'searching'}
        <h3 class="text-xl font-bold">Looking for nearby maps…</h3>
        <p class="text-gray-700">We found your location.</p>
      {:else if slow}
        <h3 class="text-xl font-bold">Still finding your location…</h3>
        <p class="text-gray-700">This can take a little longer indoors.</p>
      {:else}
        <h3 class="text-xl font-bold">Finding your location…</h3>
        <p class="text-gray-700">
          If your browser asks, allow location access.
        </p>
      {/if}
    {/if}
  </div>
</div>
