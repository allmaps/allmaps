<script lang="ts">
  import {
    ArrowClockwise as RetryIcon,
    Clock as ClockIcon,
    GpsSlash as GpsSlashIcon,
    LockSimple as LockIcon
  } from 'phosphor-svelte'

  import { getGeolocationError } from '$lib/shared/geolocation.js'
  import { getSensorsState } from '$lib/state/sensors.svelte.js'

  type Props = {
    error: GeolocationPositionError
    compact?: boolean
  }

  let { error, compact = false }: Props = $props()

  const sensorsState = getSensorsState()
  const icons = {
    denied: LockIcon,
    timeout: ClockIcon,
    unavailable: GpsSlashIcon
  }
  const details = $derived(getGeolocationError(error.code))
  const Icon = $derived(icons[details.reason])
</script>

{#if compact}
  <div
    class="pointer-events-auto rounded-xl bg-white px-3 py-1 text-center text-sm text-black shadow-lg"
  >
    <p role="status">{details.title}</p>
    <button
      type="button"
      class="min-h-11 font-medium underline"
      onclick={() => sensorsState.watchPosition()}
    >
      Try again
    </button>
  </div>
{:else}
  <div
    class="flex size-12 items-center justify-center rounded-full bg-orange-100 text-orange-700"
    aria-hidden="true"
  >
    <Icon size="28" />
  </div>
  <h3 class="text-xl font-bold">{details.title}</h3>
  <p class="text-gray-700">{details.message}</p>
  <button
    type="button"
    class="mt-2 flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg bg-black px-5 py-2 font-medium text-white hover:bg-gray-800"
    onclick={() => sensorsState.watchPosition()}
  >
    <RetryIcon size="20" weight="bold" />
    Try again
  </button>
{/if}
