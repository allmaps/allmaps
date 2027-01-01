<script lang="ts">
  import { useAsyncOptions } from '@ui-sdk/svelte/async-options'
  import { ComboboxInput } from '@ui-sdk/svelte/combobox'
  import MagnifyingGlassIcon from 'phosphor-svelte/lib/MagnifyingGlassIcon'
  import MapPinIcon from 'phosphor-svelte/lib/MapPinIcon'
  import XIcon from 'phosphor-svelte/lib/XIcon'
  import * as Combobox from '../../../combobox.js'
  import type { PlaceSearchProvider } from '../../../shared/geocoder/place-search.js'
  import type { GeocoderGeoJsonFeature } from '../../../shared/geocoder/types.js'

  let {
    providers,
    providerLabels,
    onselect,
    label = 'Search places',
    open = $bindable(false)
  }: {
    providers: PlaceSearchProvider[]
    providerLabels?: Record<string, string>
    onselect: (feature: GeocoderGeoJsonFeature) => void
    label?: string
    open?: boolean
  } = $props()

  const results = useAsyncOptions<GeocoderGeoJsonFeature>(
    async (query, { signal }) => {
      if (!query) return []
      const responses = await Promise.allSettled(
        providers.map((provider) => provider.search(query, signal))
      )
      const features = responses.flatMap((response) =>
        response.status === 'fulfilled' ? response.value.slice(0, 5) : []
      )
      signal.throwIfAborted()
      if (
        !features.length &&
        responses.some((response) => response.status === 'rejected')
      ) {
        throw new Error('Place search failed')
      }
      return features
    },
    { debounce: 300 }
  )

  const features = $derived(
    new Map(
      (results.state.status === 'idle' ? results.state.items : []).map(
        (feature) => [feature.properties.id, feature]
      )
    )
  )
  const items = $derived(
    Array.from(features, ([value, feature]) => ({
      value,
      label: feature.properties.data.label
    }))
  )
</script>

<Combobox.Root
  bind:open
  {items}
  filter={false}
  status={results.state.status}
  onQueryChange={(query, details) => {
    if (details.reason !== 'item-press') results.setQuery(query.trim())
  }}
  onValueChange={(value) => {
    const feature = value && features.get(value)
    if (feature) onselect(feature)
  }}
>
  <div class="relative flex items-center">
    <MagnifyingGlassIcon
      class="pointer-events-none absolute start-3 size-5 text-muted-foreground"
      aria-hidden="true"
    />
    <ComboboxInput
      aria-label={label}
      placeholder={label}
      autocomplete="off"
      spellcheck={false}
      class="allmaps-ui allmaps-select-trigger cursor-text px-10"
    />
    <Combobox.Clear
      aria-label="Clear search"
      class="absolute end-2 grid size-6 cursor-pointer place-items-center rounded-md bg-transparent text-muted-foreground hover:bg-menu-highlight hover:text-foreground"
    >
      <XIcon size={16} aria-hidden="true" />
    </Combobox.Clear>
  </div>
  <Combobox.Content
    class="pointer-events-auto"
    loading="Searching…"
    error="Could not search places. Try again."
    empty={results.state.query
      ? 'No places found.'
      : 'Type a place name to search.'}
  >
    {#snippet children(item)}
      {@const properties = features.get(item.value)?.properties}
      {@const provider = properties?.provider}
      {@const badge =
        provider &&
        (providerLabels
          ? providerLabels[provider.id]
          : providers.length > 1
            ? provider.label
            : undefined)}
      <MapPinIcon
        class="size-5 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <span class="min-w-0 flex-1 text-sm font-medium">{item.label}</span>
      {#if badge}
        <span
          class="max-w-1/2 truncate rounded-full bg-foreground/10 px-2 py-0.5 text-xs font-medium text-foreground"
          title={provider?.label}>{badge}</span
        >
      {/if}
    {/snippet}
  </Combobox.Content>
</Combobox.Root>
