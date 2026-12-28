<script lang="ts">
  import { Image } from '@allmaps/iiif-parser'
  import { Thumbnail } from '@allmaps/ui'

  import type { MapImportImage } from '$lib/map-import.js'

  let { image }: { image: MapImportImage } = $props()

  const resource = $derived(image.maps[0].resource)
  const masks = $derived(image.maps.map(({ resourceMask }) => resourceMask))
  let imageInfo = $state.raw<unknown>()
  let failed = $state(false)
  let directLoaded = $state(false)
  let directFailed = $state(false)

  const serviceUri = $derived.by(() => {
    const url = URL.parse(resource.id)
    if (url?.protocol === 'https:' || url?.protocol === 'http:') return url.href
  })

  const directUrl = $derived.by(() => {
    const { type, width, height } = resource
    if (!serviceUri || !width || !height || type === 'Canvas') return
    const thumbnailWidth = Math.min(width, 144)
    const thumbnailHeight = Math.max(
      1,
      Math.round((thumbnailWidth * height) / width)
    )
    const size =
      type === 'ImageService3'
        ? `${thumbnailWidth},${thumbnailHeight}`
        : `${thumbnailWidth},`
    const quality = type === 'ImageService1' ? 'native' : 'default'
    return Image.getRequestUrl(serviceUri, `full/${size}/0/${quality}.jpg`)
  })

  $effect(() => {
    if (directUrl && !directFailed) return
    const infoUrl = serviceUri && Image.getInfoUrl(serviceUri)
    if (!infoUrl || resource.type === 'Canvas') {
      failed = true
      return
    }
    const controller = new AbortController()
    void fetch(infoUrl, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)])
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load IIIF image info')
        const info: unknown = await response.json()
        if (!info || typeof info !== 'object')
          throw new Error('Invalid IIIF image info')
        if (!controller.signal.aborted) imageInfo = info
      })
      .catch(() => {
        if (!controller.signal.aborted) failed = true
      })
    return () => controller.abort()
  })
</script>

{#snippet unavailable()}
  <span
    class="grid h-full place-content-center px-1 text-center text-[0.65rem] text-gray-600"
  >
    Thumbnail unavailable
  </span>
{/snippet}

<div
  class="relative h-16 w-24 shrink-0 overflow-hidden rounded-md border border-gray-200 bg-gray-100"
>
  {#if directUrl && !directFailed}
    <img
      src={directUrl}
      alt="IIIF preview with incoming map masks"
      loading="lazy"
      referrerpolicy="no-referrer"
      class="h-full w-full object-contain"
      onload={() => (directLoaded = true)}
      onerror={() => (directFailed = true)}
    />
    {#if directLoaded && resource.width && resource.height}
      <svg
        class="pointer-events-none absolute inset-0 h-full w-full"
        viewBox="0 0 {resource.width} {resource.height}"
        aria-hidden="true"
      >
        {#each masks as mask, index (index)}
          <polygon
            points={mask.map((point) => point.join(',')).join(' ')}
            class="fill-pink-500/15 stroke-pink-600"
            stroke-width="1.5"
            vector-effect="non-scaling-stroke"
          />
        {/each}
      </svg>
    {/if}
  {:else if failed}
    {@render unavailable()}
  {:else if imageInfo}
    <svelte:boundary>
      <Thumbnail
        {imageInfo}
        width={96}
        height={64}
        sourceWidth={resource.width}
        sourceHeight={resource.height}
        mode="contain"
        resourceMasks={masks}
        alt="IIIF preview with incoming map masks"
        errorSnippet={unavailable}
      />
      {#snippet failed()}
        {@render unavailable()}
      {/snippet}
    </svelte:boundary>
  {:else}
    <span class="grid h-full place-content-center text-[0.65rem] text-gray-500">
      Loading preview…
    </span>
  {/if}
</div>
