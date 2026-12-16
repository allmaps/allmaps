<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- Viewer is a separate app. */
  import { generateAnnotation } from '@allmaps/annotation'
  import * as Dialog from '@allmaps/ui/dialog'
  import { Pagination } from '@allmaps/ui/pagination'
  import { SegmentedControl } from '@allmaps/ui/segmented-control'
  import ArrowSquareOutIcon from 'phosphor-svelte/lib/ArrowSquareOutIcon'
  import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon'
  import WarningIcon from 'phosphor-svelte/lib/WarningIcon'
  import { Button } from '@allmaps/ui/button'
  import {
    importedImageViewerUrl,
    MAP_IMPORT_PAGE_SIZE,
    reviewStatus,
    type summarizeReviews,
    MAP_IMPORT_SAVE_REQUEST_LIMIT,
    type ImageReview,
    type MapImportImage
  } from '../map-import.js'
  import type { IiifEntry } from '../resource-import.js'
  import MapImportThumbnail from './MapImportThumbnail.svelte'

  let {
    images,
    reviews,
    overview,
    checking,
    page,
    onPageChange,
    busy,
    replaceExisting,
    iiif,
    blocked,
    submitted,
    viewerBaseUrl,
    annotationsBaseUrl
  }: {
    images: MapImportImage[]
    reviews: ReadonlyMap<string, ImageReview>
    overview: ReturnType<typeof summarizeReviews>
    checking: boolean
    page: number
    onPageChange: (page: number) => void
    busy: boolean
    replaceExisting: boolean
    iiif: IiifEntry[]
    blocked: IiifEntry[]
    submitted: number
    viewerBaseUrl: string
    annotationsBaseUrl: string
  } = $props()

  type View = (typeof options)[number]['value']
  let selected = $state<View>()
  let resourcePage = $state(0)
  let conflictPage = $state(0)
  const { conflicts, problems, unchecked } = $derived(overview)
  const format = new Intl.NumberFormat('en').format
  const options = [
    { value: 'images', label: 'Images' },
    { value: 'conflicts', label: 'Conflicts' },
    { value: 'iiif', label: 'IIIF' }
  ] as const
  const counts = $derived({
    images: images.length,
    conflicts: conflicts.length,
    iiif: iiif.length
  })
  const sections = $derived(options.filter(({ value }) => counts[value] > 0))
  const view = $derived(
    sections.find((item) => item.value === selected)?.value ?? sections[0].value
  )
  const rows = $derived(view === 'conflicts' ? conflicts : images)
  const total = $derived(counts[view])
  const index = $derived(
    view === 'iiif'
      ? resourcePage
      : view === 'conflicts'
        ? Math.min(conflictPage, Math.ceil(total / MAP_IMPORT_PAGE_SIZE) - 1)
        : page - 1
  )
  const start = $derived(index * MAP_IMPORT_PAGE_SIZE)
  const end = $derived(Math.min(start + MAP_IMPORT_PAGE_SIZE, total))
  const canRetry = $derived(
    view === 'images' &&
      rows
        .slice(start, end)
        .some((image) => reviews.get(image.imageId)?.reviewFailed)
  )

  function changePage(next: number) {
    if (view === 'iiif') resourcePage = next
    else if (view === 'conflicts') conflictPage = next
    else onPageChange(next + 1)
  }

  function savedUrl(id: string) {
    return importedImageViewerUrl(viewerBaseUrl, annotationsBaseUrl, id)
  }

  function previewUrl(image: MapImportImage) {
    const annotation = generateAnnotation(
      image.maps.length === 1 ? image.maps[0] : image.maps
    )
    return (
      viewerBaseUrl.replace(/\/+$/, '') +
      '/#' +
      new URLSearchParams({ data: JSON.stringify(annotation) })
    )
  }

  function maps(count: number) {
    return count + (count === 1 ? ' map' : ' maps')
  }

  const badge = {
    'Not checked': 'bg-gray-100 text-gray-700',
    Ready: 'bg-green-100 text-green-900',
    Queued: 'bg-blue-100 text-blue-900',
    Imported: 'bg-green-100 text-green-900',
    Conflict: 'bg-orange-100 text-orange-900',
    'Too large': 'bg-red-100 text-red-800',
    'Check failed': 'bg-red-100 text-red-800',
    'Upload failed': 'bg-red-100 text-red-800'
  }
</script>

{#snippet viewerLink(
  url: string,
  label: string,
  imageId: string,
  count?: number
)}
  <a
    href={url}
    target="_blank"
    rel="noreferrer"
    aria-label={`${label}${count === undefined ? '' : ', ' + maps(count)} for image ${imageId} in Allmaps Viewer`}
    class={[
      'inline-flex items-center text-sm font-medium text-gray-900 underline-offset-2 hover:text-pink hover:underline focus-visible:outline-2',
      count === undefined
        ? 'gap-1 focus-visible:outline-offset-2'
        : 'min-w-0 justify-between gap-2 px-2 py-2 hover:bg-gray-100/50 focus-visible:-outline-offset-2 sm:px-4'
    ]}
  >
    {#if count === undefined}
      {label}
    {:else}
      <span class="flex flex-wrap items-baseline gap-x-2 font-normal">
        {label}
        <strong class="font-semibold whitespace-nowrap tabular-nums"
          >{maps(count)}</strong
        >
      </span>
    {/if}
    <ArrowSquareOutIcon class="shrink-0" aria-hidden="true" size={15} /></a
  >
{/snippet}

<Dialog.Root
  onOpenChange={(open: boolean) => {
    if (open)
      selected = problems
        ? 'images'
        : conflicts.length
          ? 'conflicts'
          : blocked.length
            ? 'iiif'
            : undefined
  }}
>
  <Dialog.Trigger
    class={[
      'group flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-3 py-2.5 text-start text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2',
      problems
        ? 'bg-red-100/60 text-red-900 hover:bg-red-100'
        : conflicts.length
          ? 'bg-orange-100/60 text-orange-900 hover:bg-orange-100'
          : 'bg-gray-100/60 text-gray-800 hover:bg-gray-100'
    ]}
  >
    {#if conflicts.length || problems}
      <WarningIcon
        weight="fill"
        class={['shrink-0', problems ? 'text-red-700' : 'text-orange-700']}
        size={18}
        aria-hidden="true"
      />
    {/if}
    <span class="min-w-0 grow" aria-live="polite">
      {#if conflicts.length}
        <span class="block"
          >{conflicts.length}
          {conflicts.length === 1 ? 'image already has' : 'images already have'} maps</span
        >
      {/if}
      {#if problems}
        <span class="block"
          >{problems}
          {problems === 1 ? 'image needs' : 'images need'} attention</span
        >
      {/if}
      {#if checking}
        <span class="block">Checking existing maps…</span>
      {:else if unchecked}
        <span class="block"
          >{unchecked} of {images.length} images not yet checked</span
        >
      {:else if !problems && !conflicts.length}
        View details
      {/if}
    </span>
    {#if conflicts.length || problems || unchecked || checking}
      <span class="ms-auto shrink-0 font-semibold group-hover:underline"
        >Review</span
      >
    {/if}
    <CaretRightIcon
      size={15}
      weight="bold"
      class="shrink-0"
      aria-hidden="true"
    />
  </Dialog.Trigger>

  <Dialog.Content
    portalProps={{}}
    initialFocus="content"
    class="max-h-[calc(100dvh-2rem)] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-2xl bg-white p-0 text-start font-sans sm:max-w-3xl"
  >
    <Dialog.Header
      class="gap-3 border-b border-gray-200 px-4 py-5 text-start sm:px-6"
    >
      <Dialog.Title class="pe-10 text-xl">Import details</Dialog.Title>
      {#if sections.length > 1}
        <SegmentedControl
          aria-label="Resources to review"
          items={sections}
          value={view}
          onValueChange={(next) => (selected = next)}
          class="w-full min-w-0 [&>button[data-checked]]:text-pink-800 max-sm:[&>button]:min-w-0 max-sm:[&>button]:px-1 max-sm:[&>button]:text-xs max-sm:[&>button]:whitespace-normal"
        >
          {#snippet children({ value, label })}
            <span>
              {label}
              <span
                class="text-xs font-normal text-muted-foreground tabular-nums contrast-more:text-foreground"
                >{format(counts[value])}</span
              >
            </span>
          {/snippet}
        </SegmentedControl>
      {/if}
      {#if view === 'iiif'}
        <Dialog.Description class="text-gray-700">
          {#if sections.length === 1}
            {format(total)} IIIF {total === 1 ? 'resource' : 'resources'} ·
          {/if}
          {format(submitted)} submitted. Allmaps fetches these resources by URL.
        </Dialog.Description>
      {:else if sections.length === 1 || unchecked}
        <Dialog.Description class="text-gray-700">
          {#if sections.length === 1}
            {format(total)}
            {total === 1 ? 'image' : 'images'}
            {#if unchecked}
              ·
            {/if}
          {/if}
          {#if unchecked}{format(unchecked)} not yet checked{/if}
        </Dialog.Description>
      {/if}
    </Dialog.Header>

    {#key view + index}
      <div
        class="min-w-0 overflow-y-auto overscroll-contain bg-gray-100/50 px-3 py-4 sm:px-6"
      >
        {#if view === 'iiif'}
          <ul
            aria-label="IIIF resources"
            class="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white text-sm"
          >
            {#each iiif.slice(start, end) as entry, i (entry)}
              <li class="space-y-1 px-4 py-3">
                <p
                  class="flex flex-wrap items-center justify-between gap-2 font-semibold"
                >
                  {entry.resource === 'images' ? 'Image service' : 'Manifest'}
                  {#if blocked.includes(entry)}
                    <span class="text-red-800"
                      >Outside organization domains</span
                    >
                  {:else if start + i < submitted}
                    <span class="text-blue-800">Submitted</span>
                  {/if}
                </p>
                <p class="wrap-anywhere text-gray-700">{entry.url}</p>
              </li>
            {/each}
          </ul>
        {:else}
          <ul aria-label="Images in this upload" class="space-y-3">
            {#each rows.slice(start, end) as image (image.imageId)}
              {@const review = reviews.get(image.imageId)}
              {@const status = reviewStatus(image, review)}
              {@const conflict = !!review?.existing?.existingMapCount}
              {@const count = image.maps.length}
              <li
                class={[
                  'grid min-w-0 grid-cols-1 gap-3 rounded-xl border bg-white p-3 text-sm sm:p-4',
                  conflict ? 'border-orange-400' : 'border-gray-200'
                ]}
              >
                <div class="flex items-center gap-3">
                  <MapImportThumbnail {image} />
                  <div class="min-w-0 grow space-y-1">
                    <div
                      class="flex flex-wrap items-center justify-between gap-1"
                    >
                      <p class="font-semibold text-gray-900">
                        Image <span class="font-mono text-xs wrap-anywhere"
                          >{image.imageId}</span
                        >
                      </p>
                      <span
                        class={[
                          'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold',
                          badge[status]
                        ]}
                      >
                        {#if conflict}<WarningIcon
                            size={14}
                            weight="fill"
                            aria-hidden="true"
                          />{/if}
                        {review?.skipped && conflict
                          ? 'Conflict · skipped'
                          : status}
                      </span>
                    </div>
                    <p class="wrap-anywhere text-xs leading-5 text-gray-700">
                      {image.imageUri}
                    </p>
                    {#if !conflict}
                      <p class="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span class="font-medium"
                          >{maps(
                            review?.imported?.mapIds.length ?? count
                          )}</span
                        >
                        {#if review?.imported}
                          {@render viewerLink(
                            savedUrl(review.imported.canonicalImageId),
                            'View imported maps',
                            image.imageId
                          )}
                        {:else}
                          {@render viewerLink(
                            previewUrl(image),
                            'Preview upload',
                            image.imageId
                          )}
                        {/if}
                      </p>
                    {/if}
                  </div>
                </div>
                {#if conflict && review?.existing}
                  <div
                    class="grid grid-cols-2 divide-x divide-gray-200 overflow-hidden rounded-lg border border-gray-200 bg-white"
                  >
                    {@render viewerLink(
                      savedUrl(image.imageId),
                      'In Allmaps',
                      image.imageId,
                      review.existing.existingMapCount
                    )}
                    {@render viewerLink(
                      previewUrl(image),
                      'In this upload',
                      image.imageId,
                      count
                    )}
                  </div>
                  <div
                    class="space-y-1 rounded-lg bg-orange-100/60 px-3 py-2 text-orange-900"
                  >
                    {#if review.previousMapCount !== undefined}
                      <p>
                        The existing map count changed from {review.previousMapCount}
                        to {review.existing.existingMapCount} after review.
                      </p>
                    {/if}
                    <p>
                      {#if replaceExisting}
                        Confirming will permanently replace {maps(
                          review.existing.existingMapCount
                        )} with {maps(count)} on this image.
                      {:else if review.skipped}
                        This image was skipped. The existing maps were kept.
                      {:else}
                        This image will be skipped. Allmaps will keep the
                        existing maps.
                      {/if}
                    </p>
                  </div>
                {/if}
                {#if status === 'Too large'}
                  <p class="text-red-800">
                    The maps for this image exceed the save limit of {MAP_IMPORT_SAVE_REQUEST_LIMIT /
                      1024} KiB. This image cannot be uploaded.
                  </p>
                {:else if status === 'Check failed'}
                  <p class="text-red-800">
                    Could not check for existing maps. Retry the check before
                    replacing any maps.
                  </p>
                {:else if status === 'Upload failed'}
                  <p class="text-red-800">
                    Could not confirm the upload for this image.
                  </p>
                {:else if review?.imported?.manifestProcessingWarning}
                  <p class="text-orange-900">
                    {review.imported.manifestProcessingWarning}
                  </p>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/key}
    <div
      class="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 px-4 py-3 sm:px-6"
    >
      <p class="text-sm text-gray-700" aria-live="polite">
        {start + 1}–{end} of {total}
      </p>
      {#if canRetry}
        <Button disabled={busy} onclick={() => onPageChange(page)}
          >Retry check</Button
        >
      {/if}
      {#if total > MAP_IMPORT_PAGE_SIZE}
        <Pagination
          aria-label="Import pages"
          count={total}
          page={index}
          perPage={MAP_IMPORT_PAGE_SIZE}
          disabled={busy}
          onPageChange={changePage}
        />
      {/if}
      <Dialog.Close
        class="cursor-pointer rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold hover:bg-gray-100/50 focus-visible:outline-2 focus-visible:outline-offset-2"
        >Done</Dialog.Close
      >
    </div>
  </Dialog.Content>
</Dialog.Root>
