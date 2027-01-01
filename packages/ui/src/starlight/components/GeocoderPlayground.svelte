<script lang="ts">
  import {
    Geocoder,
    createGeocodeEarthProvider,
    type GeocoderGeoJsonFeature
  } from '$lib/geocoder.js'
  import { Checkbox } from '$lib/checkbox.js'
  import Playground from './Playground.svelte'

  const key: string | undefined = import.meta.env.PUBLIC_GEOCODE_EARTH_KEY
  const providers = key ? [createGeocodeEarthProvider(key)] : []

  let showProvider = $state(false)
  let place = $state.raw<GeocoderGeoJsonFeature>()
</script>

<Playground>
  {#snippet preview()}
    <div
      class="w-full max-w-sm space-y-3 rounded-xl border border-border bg-background p-4 text-foreground"
    >
      {#if providers.length}
        <Geocoder
          {providers}
          providerLabels={showProvider ? { ge: 'Geocode Earth' } : {}}
          onselect={(feature) => (place = feature)}
        />
        {#if place}
          <output class="block text-sm">{place.properties.data.label}</output>
        {/if}
      {:else}
        <p class="text-sm text-muted-foreground">
          Set <code>PUBLIC_GEOCODE_EARTH_KEY</code> to enable place search.
        </p>
      {/if}
    </div>
  {/snippet}
  {#snippet controls()}
    {#if providers.length}
      <Checkbox bind:checked={showProvider}>Show provider pill</Checkbox>
    {/if}
  {/snippet}
</Playground>
