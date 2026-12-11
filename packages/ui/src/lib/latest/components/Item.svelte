<script lang="ts">
  import { onMount } from 'svelte'

  import MapMonster from '$lib/components/MapMonster.svelte'

  import {
    parseGeoreferencedMap,
    getDisplayMap
  } from '$lib/latest/shared/map.js'

  import { geometryToPath } from '$lib/latest/shared/geometry.js'
  import { getUrls, type LinkBaseUrls } from '$lib/latest/shared/urls.js'

  import { getUiState } from '$lib/latest/state/ui.svelte.js'

  import type { GeoreferencedMap } from '@allmaps/annotation'

  import type { DisplayMap, Urls } from '$lib/latest/shared/types.js'

  const uiState = getUiState()

  type Props = {
    apiMap: unknown
    linkBaseUrls: LinkBaseUrls
    showProperties: boolean
    showUrls: boolean
    strokeColor: string
    backgroundColor: string
  }

  let {
    apiMap,
    linkBaseUrls,
    showProperties,
    showUrls,
    strokeColor,
    backgroundColor
  }: Props = $props()

  let urls: Urls | undefined = $state()
  let map: GeoreferencedMap | undefined
  let displayMap: DisplayMap | undefined = $state()
  let error: string | undefined = $state()

  onMount(async () => {
    try {
      map = parseGeoreferencedMap(apiMap)
      urls = await getUrls(map, linkBaseUrls)
      displayMap = await getDisplayMap(map, apiMap)
    } catch (err) {
      if (err instanceof Error) {
        error = err.message
      }

      uiState.errorCount += 1
    }
  })
</script>

<li
  data-error={error}
  class={`${
    error ? 'bg-gray/20' : backgroundColor
  } rounded-lg aspect-square p-1.5 relative overflow-hidden @container`}
>
  <div
    class="flex flex-col justify-between pointer-events-none *:pointer-events-auto h-full relative z-10
    text-xs @min-[200px]:text-base"
  >
    <div class="space-y-1">
      {#if displayMap}
        <div
          class="break-all font-bold font-mono mask-type-luminance [text-shadow:0_0_1rem_#fff]"
        >
          {displayMap.hostname}
        </div>

        {#if displayMap.timeAgo}
          <div>updated {displayMap.timeAgo}</div>
        {/if}
      {/if}
      {#if showUrls && urls}
        <div>
          <a class="underline" href={urls?.editor}>editor</a> /
          <a class="underline" href={urls?.viewer}>viewer</a> /
          <a class="underline" href={urls?.annotation}>annotation</a>
        </div>
      {/if}
    </div>

    {#if error}
      <div class="font-bold text-center">
        {error}
      </div>
    {:else if displayMap && showProperties}
      <div class="flex flex-row justify-between text-center">
        <span>{displayMap.properties.gcpCount} gcps</span>
        <span>{displayMap.properties.resourceMaskPointCount} mask pts</span>
        <span>{displayMap.properties.areaStr || ''}</span>
      </div>
    {/if}
  </div>
  {#if error}
    <a
      href={urls?.editor}
      class="absolute left-0 top-0 w-full h-full p-1.5 flex items-center justify-center"
    >
      <div class="opacity-40">
        <MapMonster mood="sad" color="gray" />
      </div>
    </a>
  {:else if displayMap?.polygon}
    <a
      href={urls?.viewer}
      class="absolute left-0 top-0 w-full h-full p-1.5"
      aria-label="Open in Allmaps Viewer"
    >
      <svg viewBox="0 0 100 100">
        <path
          class={`${strokeColor} fill-none stroke-2 z-0`}
          d={geometryToPath(displayMap?.polygon)}
        />
      </svg>
    </a>
  {/if}
</li>
