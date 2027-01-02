<script lang="ts">
  import { onMount } from 'svelte'
  import { beforeNavigate } from '$app/navigation'
  import { page } from '$app/state'

  import { blue } from '@allmaps/tailwind'

  import { Collection } from '@allmaps/ui'

  import { getTitle, getDescription } from '$lib/shared/head.js'

  import { getMapsState } from '$lib/state/maps.svelte.js'
  import { getUiState } from '$lib/state/ui.svelte.js'

  import Title from '$lib/components/Title.svelte'
  import Thumbnail from '$lib/components/Thumbnail.svelte'
  import DotsPattern from '$lib/components/DotsPattern.svelte'
  import Footer from '$lib/components/Footer.svelte'
  import NearbyMapsStatus from '$lib/components/NearbyMapsStatus.svelte'
  import Route from '$lib/components/Route.svelte'

  import type { PageProps } from './$types.js'

  import { OG_IMAGE_SIZE } from '$lib/shared/constants.js'

  let { data }: PageProps = $props()

  const mapsState = getMapsState()
  const uiState = getUiState()

  let ogImageUrl = $derived(`${page.url.href}allmaps-here.jpg`)

  beforeNavigate(() => {
    // TODO: don't know if this try/catch is necessary
    // I'm trying to solve a bug where the browser hangs when
    // going back to this page
    try {
      uiState.mapsScrollTop = document.documentElement.scrollTop
    } catch {
      console.log("Couldn't access document.documentElement.scrollTop")
    }
  })

  async function restoreScrollTop(scrollTop: number) {
    // TODO: maybe await tick()? hangs the browser? Now trying with setTimeout.
    // Wait for the DOM to be ready
    // await tick()

    // TODO: don't know if this try/catch is necessary
    // I'm trying to solve a bug where the browser hangs when
    // going back to this page
    try {
      document.documentElement.scrollTop = scrollTop
    } catch {
      console.log("Couldn't set document.documentElement.scrollTop")
    }
  }

  onMount(() => {
    if (uiState.mapsScrollTop) {
      setTimeout(() => restoreScrollTop(uiState.mapsScrollTop), 50)
    }
  })
</script>

<svelte:head>
  <title>Allmaps Here</title>
  <meta name="title" content="Allmaps Here" />
  <meta property="og:title" content={getTitle()} />
  <meta name="description" content={getDescription()} />
  <meta property="og:description" content={getDescription()} />

  <meta property="og:image" content={ogImageUrl} />
  <meta name="og:image:secure_url" content={ogImageUrl} />
  <meta property="og:image:width" content={String(OG_IMAGE_SIZE.width)} />
  <meta property="og:image:height" content={String(OG_IMAGE_SIZE.height)} />

  <meta property="og:url" content={page.url.href} />
  <meta property="og:site_name" content="Allmaps Here" />
  <meta property="og:locale" content="en" />
  <meta property="og:type" content="website" />
</svelte:head>

<div class="flex flex-col items-center gap-4">
  <div
    class="absolute -z-10 top-0 w-full h-full overflow-hidden flex justify-center items-center"
  >
    <div
      id="pins"
      class="bg-no-repeat w-3xl min-w-2xl h-full
      bg-size-[80%] sm:bg-size-[100%]
      bg-position-[center_40px] sm:bg-position-[center_0px]
      transition-all"
    ></div>
  </div>
  <section
    class="max-w-2xl w-full flex flex-col p-4 gap-6 items-center justify-center my-2 sm:my-6"
  >
    <div class="max-w-md w-full flex flex-col gap-2 items-center text-center">
      <div class="mb-4">
        <Title name="Here" />
      </div>
      <h2 class="text-lg font-bold">
        Find historic maps around your current location
      </h2>
      <p class="text-black max-w-md">
        Drop a pin on any map and send a digital postcard to share your location
        with a friend!
      </p>
    </div>
  </section>
</div>

<section class="bg-blue-200 shrink-0 grow">
  <DotsPattern color={blue}>
    {#if mapsState.mapsFromCoordinates.size > 0}
      <div class="h-full flex flex-col">
        <section
          class="h-full px-3 py-6 flex flex-col gap-6 justify-between
            overflow-hidden max-w-4xl w-full m-auto"
        >
          <Collection>
            {#each mapsState.mapsFromCoordinates as [mapId, map] (mapId)}
              <Thumbnail {mapId} {map} geojsonRoute={data.geojsonRoute} />
            {/each}
          </Collection>

          {#if mapsState.mapsWithImageInfo.length}
            <div class="place-self-center">
              <Route geojsonRoute={data.geojsonRoute} />
            </div>
          {/if}
        </section>
        {#if mapsState.mapsWithImageInfo.length}
          <Footer />
        {/if}
      </div>
    {:else}
      <NearbyMapsStatus />
    {/if}
  </DotsPattern>
</section>

<style scoped>
  #pins {
    background-image: url('$lib/images/pins.svg');
  }
</style>
