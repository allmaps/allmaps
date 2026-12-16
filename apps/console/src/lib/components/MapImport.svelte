<script lang="ts">
  import { isHttpError } from '@sveltejs/kit'
  import { SvelteMap } from 'svelte/reactivity'
  import { onDestroy } from 'svelte'
  import { Dropzone } from '@allmaps/ui/dropzone'
  import { Button } from '@allmaps/ui/button'
  import FileCodeIcon from 'phosphor-svelte/lib/FileCodeIcon'
  import LinkSimpleIcon from 'phosphor-svelte/lib/LinkSimpleIcon'
  import { Checkbox } from '@allmaps/ui/checkbox'
  import { importIiif } from '$lib/iiif-import.remote.js'
  import { importFileTypes, type IiifImport } from '$lib/iiif-import.js'
  import {
    prepareResourceImport,
    nextIiifBatch,
    type IiifEntry
  } from '$lib/resource-import.js'

  import {
    MAP_IMPORT_BATCH_SIZE,
    MAP_IMPORT_FILE_LIMIT,
    MAP_IMPORT_FILE_LIMIT_LABEL,
    MAP_IMPORT_PAGE_SIZE,
    conflictReview,
    summarizeReviews,
    importAction
  } from '$lib/map-import.js'
  import { importMaps, previewMapImport } from '$lib/map-import.remote.js'
  import MapImportDetails from './MapImportDetails.svelte'

  import type {
    ImageReview,
    MapImportImage,
    MapImportResult
  } from '$lib/map-import.js'

  type Props = {
    allowAnnotations?: boolean
    organizationId?: string
    domains?: string[]
    annotationsBaseUrl: string
    viewerBaseUrl: string
  }

  type ImportSummary = {
    total: number
    queued: number
    imported: number
    skipped: number
    failed: number
  }

  let {
    annotationsBaseUrl,
    viewerBaseUrl,
    allowAnnotations = false,
    organizationId,
    domains
  }: Props = $props()

  let isUrl = $state(false)
  let replaceExisting = $state(false)
  let confirmation: HTMLDialogElement
  let discovery: AbortController | undefined
  let iiif = $state.raw<IiifEntry[]>([])
  let single = $state.raw<IiifImport>()
  let submitted = $state(0)
  const manifestCount = $derived(
    iiif.filter(({ resource }) => resource === 'manifests').length
  )
  const serviceCount = $derived(iiif.length - manifestCount)
  const blocked = $derived(
    iiif.filter(
      ({ url }) => domains && !domains.includes(new URL(url).hostname)
    )
  )
  onDestroy(() => discovery?.abort())
  let pending = $state<'preparing' | 'reviewing' | 'importing'>()
  let filename = $state('')
  let message = $state('')
  let images = $state.raw<MapImportImage[]>([])
  let page = $state(1)
  let summary = $state<ImportSummary>()

  const reviews = new SvelteMap<string, ImageReview>()
  const pageImages = $derived(
    images.slice((page - 1) * MAP_IMPORT_PAGE_SIZE, page * MAP_IMPORT_PAGE_SIZE)
  )
  const remaining = $derived(
    images.filter(
      (image) =>
        !image.exceedsSaveLimit &&
        !reviews.get(image.imageId)?.imported &&
        !reviews.get(image.imageId)?.queued
    )
  )
  const mapCount = $derived(
    images.reduce((count, image) => count + image.maps.length, 0)
  )

  const overview = $derived(summarizeReviews(images, reviews))
  const action = $derived(
    importAction(
      remaining.length,
      iiif.length - submitted,
      overview,
      replaceExisting
    )
  )
  const onlyConflicts = $derived(action === 'replace')
  const replacing = $derived(onlyConflicts || action === 'upload-and-replace')

  function reset() {
    discovery?.abort()
    discovery = undefined
    pending = undefined
    iiif = []
    single = undefined
    submitted = 0
    filename = ''
    images = []
    reviews.clear()
    message = ''
    summary = undefined
    replaceExisting = false
    page = 1
  }

  async function prepare(source: File | string) {
    if (pending) return
    reset()
    discovery = new AbortController()
    const { signal } = discovery
    isUrl = typeof source === 'string'
    filename = typeof source === 'string' ? source : source.name
    pending = 'preparing'
    try {
      const result = await prepareResourceImport(
        source,
        signal,
        allowAnnotations
      )
      signal.throwIfAborted()
      iiif = result.iiif
      single = result.single
      images = result.images
    } catch (cause) {
      if (!signal.aborted)
        message =
          cause instanceof Error
            ? cause.message
            : 'Could not read this resource.'
    } finally {
      if (!signal.aborted) pending = undefined
    }
    if (!signal.aborted && images.length) await reviewPage(1)
  }

  async function checkExistingMaps(imageIds: string[]) {
    for (
      let index = 0;
      index < imageIds.length;
      index += MAP_IMPORT_BATCH_SIZE
    ) {
      const results = await previewMapImport(
        imageIds.slice(index, index + MAP_IMPORT_BATCH_SIZE)
      )
      for (const { imageId, existing } of results) {
        const review = reviews.get(imageId)
        reviews.set(imageId, {
          ...review,
          existing: existing ?? review?.existing,
          reviewFailed: !existing
        })
      }
    }
  }

  async function reviewPage(nextPage: number) {
    if (pending) return
    page = nextPage
    message = ''
    const imageIds = pageImages
      .filter(({ imageId, exceedsSaveLimit }) => {
        const review = reviews.get(imageId)
        return (
          !exceedsSaveLimit &&
          !review?.imported &&
          !review?.queued &&
          (!review?.existing || review.reviewFailed)
        )
      })
      .map(({ imageId }) => imageId)
    if (!imageIds.length) return

    pending = 'reviewing'
    try {
      await checkExistingMaps(imageIds)
    } catch (cause) {
      message = isHttpError(cause)
        ? cause.body.message
        : 'Could not finish reviewing this page'
      for (const imageId of imageIds) {
        const review = reviews.get(imageId)
        if (!review?.existing)
          reviews.set(imageId, { ...review, reviewFailed: true })
      }
    } finally {
      pending = undefined
    }
  }

  function recordImportResult(outcome: MapImportResult) {
    const review = reviews.get(outcome.imageId)
    if (outcome.status === 'queued') {
      reviews.set(outcome.imageId, { queued: true })
    } else if (outcome.status === 'imported') {
      reviews.set(outcome.imageId, { imported: outcome })
    } else if (outcome.status === 'conflict') {
      reviews.set(
        outcome.imageId,
        conflictReview(review, outcome.existingMapCount)
      )
    } else {
      reviews.set(outcome.imageId, { ...review, importFailed: true })
    }
  }

  function requestUpload() {
    if (replacing) confirmation.showModal()
    else void submitImport(false)
  }

  async function submitImport(overwriteExisting: boolean) {
    const queue = remaining
    if (
      pending ||
      blocked.length ||
      (!queue.length && submitted === iiif.length)
    )
      return

    pending = 'importing'
    message = ''
    try {
      while (submitted < iiif.length) {
        const batch = nextIiifBatch(iiif, submitted)
        const count = await importIiif({ organizationId, ...batch })
        submitted += count
      }
      if (!queue.length) return
      summary = {
        total: queue.length,
        queued: 0,
        imported: 0,
        skipped: 0,
        failed: 0
      }
      for (
        let index = 0;
        index < queue.length;
        index += MAP_IMPORT_BATCH_SIZE
      ) {
        const results = await importMaps({
          overwriteExisting,
          images: queue
            .slice(index, index + MAP_IMPORT_BATCH_SIZE)
            .map(({ imageId, maps }) => ({
              imageId,
              maps: JSON.stringify(maps)
            }))
        })
        for (const outcome of results) {
          recordImportResult(outcome)
          if (outcome.status === 'queued') summary.queued++
          else if (outcome.status === 'imported') summary.imported++
          else if (outcome.status === 'conflict') summary.skipped++
          else summary.failed++
        }
      }
    } catch (cause) {
      message = isHttpError(cause)
        ? cause.body.message
        : 'Could not confirm the last batch. Retry to resume.'
    } finally {
      pending = undefined
    }
  }
</script>

{#snippet review()}
  <div class="grid w-full min-w-0 gap-4 text-start">
    <div class="flex min-w-0 items-center gap-3" aria-live="polite">
      <span
        class="grid size-11 shrink-0 place-items-center rounded-xl bg-pink-100/60 text-pink-700"
      >
        {#if isUrl}
          <LinkSimpleIcon size={24} weight="bold" aria-hidden="true" />
        {:else}
          <FileCodeIcon size={26} weight="duotone" aria-hidden="true" />
        {/if}
      </span>
      <div class="min-w-0">
        <p
          class="truncate text-lg font-semibold leading-snug text-gray-900"
          title={filename}
        >
          {filename}
        </p>
        <div class="text-sm text-gray-700">
          {#if pending === 'preparing'}
            <p>Reading resource and following collections…</p>
          {/if}
          {#if single}
            <p>
              IIIF {single.type} ·
              {#if single.type === 'Collection'}
                {manifestCount} unique {manifestCount === 1
                  ? 'manifest'
                  : 'manifests'}
              {:else if single.type === 'Manifest'}
                {single.canvases}
                {single.canvases === 1 ? 'canvas' : 'canvases'}
              {:else}
                {single.width} × {single.height} pixels
              {/if}
            </p>
          {:else if iiif.length}
            <p>
              {#if manifestCount}
                {manifestCount} IIIF {manifestCount === 1
                  ? 'manifest'
                  : 'manifests'}
              {/if}
              {#if manifestCount && serviceCount}
                ·
              {/if}
              {#if serviceCount}
                {serviceCount} IIIF image {serviceCount === 1
                  ? 'service'
                  : 'services'}
              {/if}
            </p>
          {/if}
          {#if images.length}
            <p>
              {mapCount}
              {mapCount === 1 ? 'map' : 'maps'} · {images.length}
              {images.length === 1 ? 'image' : 'images'}
            </p>
          {/if}
          {#if iiif.length && (submitted || pending === 'importing')}
            <p>{submitted} of {iiif.length} submitted</p>
          {/if}
        </div>
      </div>
    </div>

    {#if blocked.length}
      <p
        role="alert"
        class="rounded-lg bg-red-100 px-3 py-2 text-sm wrap-anywhere text-red-800"
      >
        {blocked.length} outside the organization’s domains, including {new URL(
          blocked[0].url
        ).hostname}. Check the configured domains before uploading.
      </p>
    {/if}
    {#if message}
      <p
        role="alert"
        class="rounded-lg bg-red-100 px-3 py-2 text-sm wrap-anywhere text-red-800"
      >
        {message}
      </p>
    {/if}
    {#if images.length || iiif.length}
      <MapImportDetails
        {images}
        {reviews}
        {overview}
        {iiif}
        {blocked}
        {submitted}
        {page}
        onPageChange={reviewPage}
        busy={!!pending}
        checking={pending === 'reviewing'}
        replaceExisting={replacing}
        {annotationsBaseUrl}
        {viewerBaseUrl}
      />
    {/if}
    {#if overview.conflicts.length && !onlyConflicts && remaining.length}
      <Checkbox
        bind:checked={replaceExisting}
        disabled={!!pending || !!blocked.length}
      >
        Also replace existing maps
      </Checkbox>
    {/if}
    <div class="flex flex-wrap justify-end gap-2">
      <Button
        variant="ghost"
        disabled={pending === 'importing' || pending === 'reviewing'}
        onclick={reset}>{submitted || summary ? 'Done' : 'Cancel'}</Button
      >
      {#if submitted < iiif.length || remaining.length}
        <Button
          variant={replacing ? 'destructive' : 'primary'}
          disabled={!!pending || !!blocked.length}
          onclick={requestUpload}
        >
          {#if pending === 'importing'}
            Uploading…
          {:else if onlyConflicts}
            Replace maps…
          {:else if replacing}
            Upload and replace…
          {:else if submitted && submitted < iiif.length}
            Resume upload
          {:else if action === 'upload-new'}
            Upload new only
          {:else}
            Upload
          {/if}
        </Button>
      {/if}
    </div>
  </div>
{/snippet}

{#snippet hint()}
  IIIF Collection, Manifest or image info.json<br />
  {#if allowAnnotations}Georeference Annotation or AnnotationPage<br />{/if}
  JSON or newline-delimited JSON, up to {MAP_IMPORT_FILE_LIMIT_LABEL}
{/snippet}

<section aria-label="Import resources" class="space-y-4">
  <Dropzone
    title={allowAnnotations
      ? 'Drop a IIIF resource or annotation'
      : 'Drop a IIIF resource'}
    urlLabel={allowAnnotations
      ? 'IIIF, annotation or NDJSON URL'
      : 'IIIF or NDJSON URL'}
    {hint}
    accept={importFileTypes}
    maxSize={MAP_IMPORT_FILE_LIMIT}
    maxSizeLabel={MAP_IMPORT_FILE_LIMIT_LABEL}
    analyzing={pending === 'preparing' || pending === 'reviewing'}
    onFile={prepare}
    onUrl={prepare}
    review={filename ? review : undefined}
  />
  {#if summary}
    {@const processed =
      summary.queued + summary.imported + summary.skipped + summary.failed}
    <p
      aria-live="polite"
      class="rounded-md bg-gray-50 px-3 py-2 text-sm text-gray-700"
    >
      Images {processed} of {summary.total} · {summary.queued} queued
      {#if summary.imported}
        · {summary.imported} imported{/if}
      {#if summary.skipped}
        · {summary.skipped} conflicts skipped
      {/if}
      · {summary.failed} failed
    </p>
  {/if}
</section>

<dialog
  bind:this={confirmation}
  aria-labelledby="map-import-confirmation-heading"
  aria-describedby="map-import-confirmation-description"
  class="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-gray-200 bg-white p-5 shadow-xl backdrop:bg-black/50"
>
  <h2
    id="map-import-confirmation-heading"
    class="text-lg font-semibold text-gray-900"
  >
    Replace existing maps?
  </h2>
  <p
    id="map-import-confirmation-description"
    class="mt-2 text-sm leading-6 text-gray-700"
  >
    {#if onlyConflicts}
      This will permanently replace all existing maps on {remaining.length === 1
        ? 'this image'
        : 'these ' + remaining.length + ' images'}. This cannot be undone.
    {:else}
      This will upload maps for {remaining.length}
      {remaining.length === 1 ? 'image' : 'images'} and permanently replace any existing
      maps on them. This cannot be undone.
    {/if}
  </p>
  <form method="dialog" class="mt-5 flex flex-wrap justify-end gap-2">
    <Button type="submit">Cancel</Button>
    <Button
      type="button"
      data-agent-confirm="Replaces existing maps for the selected images"
      variant="destructive"
      onclick={() => {
        confirmation.close()
        void submitImport(true)
      }}
    >
      {onlyConflicts ? 'Replace maps' : 'Upload and replace'}
    </Button>
  </form>
</dialog>
