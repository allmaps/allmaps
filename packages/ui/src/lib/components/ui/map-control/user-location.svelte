<script lang="ts">
  import { untrack } from 'svelte'
  import {
    LngLat,
    LngLatBounds,
    Marker,
    type Map,
    type PaddingOptions
  } from 'maplibre-gl'
  import type { LocationState } from '../../../state/location.svelte.js'
  import LocationMarker from './location-marker.svelte'

  let {
    map,
    location,
    getPadding
  }: {
    map?: Map
    location: LocationState
    getPadding?: () => PaddingOptions | undefined
  } = $props()

  let element = $state<HTMLDivElement>()
  let center = $derived.by(() => {
    const coords = location.position?.coords
    if (coords) return new LngLat(coords.longitude, coords.latitude)
  })

  $effect(() => {
    if (!map || location.mode !== 'following') return
    const target = map
    let previous = target.getCenter()
    const movement = target.on('move', (event) => {
      const current = target.getCenter()
      if ('geolocateSource' in event) previous = current
      else if (current.distanceTo(previous) > 0.5) location.browse()
    })
    let initial = true
    $effect(() => {
      if (!center || !location.position) return
      const padding = untrack(() => getPadding?.())
      const source = { geolocateSource: true }
      if (initial) {
        initial = false
        const accuracy = Math.max(location.position.coords.accuracy, 1)
        target.fitBounds(
          LngLatBounds.fromLngLat(center, accuracy),
          { maxZoom: 15, bearing: target.getBearing(), padding, duration: 400 },
          source
        )
      } else {
        const { left = 0, right = 0, top = 0, bottom = 0 } = padding ?? {}
        target.easeTo(
          {
            center,
            offset: [(left - right) / 2, (top - bottom) / 2],
            duration: 400
          },
          source
        )
      }
    })
    return () => movement.unsubscribe()
  })

  $effect(() => {
    if (!map || !element) return
    const marker = new Marker({ element })
    const target = map
    let attached = false
    $effect(() => {
      if (!center) return
      marker.setLngLat(center)
      if (!attached) {
        marker.addTo(target)
        attached = true
      }
    })
    return () => marker.remove()
  })
</script>

{#if map && center}
  <div bind:this={element} class="pointer-events-none">
    <LocationMarker />
  </div>
{/if}
