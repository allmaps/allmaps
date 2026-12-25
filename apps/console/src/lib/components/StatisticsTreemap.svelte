<script lang="ts">
  import { Button } from '@allmaps/ui/button'
  import { SegmentedControl } from '@allmaps/ui/segmented-control'
  import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon'
  import { onDestroy, tick } from 'svelte'
  import { fade } from 'svelte/transition'
  import { prefersReducedMotion } from 'svelte/motion'
  import { hierarchy, treemap } from 'd3-hierarchy'
  import { statisticsColors } from '$lib/colors.js'
  import {
    organizationPlanDetails,
    type OrganizationPlan
  } from '$lib/organization-plans.js'
  import {
    fullZoomBox,
    moveTile,
    tileDuration,
    zoomEnter,
    zoomExit,
    type ZoomBox
  } from '$lib/treemap-motion.js'
  import type { StatisticsOrganizations } from '$lib/types.js'

  import {
    createTreemapGroups,
    type TreemapMetric,
    type TreemapTile
  } from '$lib/statistics-treemap.js'

  type Tile = TreemapTile & { children?: Tile[] }
  let {
    distribution,
    selectedOrganizationId,
    loading,
    onSelectOrganization
  }: {
    distribution: StatisticsOrganizations
    selectedOrganizationId?: string
    loading: boolean
    onSelectOrganization: (id: string | null) => void
  } = $props()
  const tooltipId = $props.id()
  let metric = $state<TreemapMetric>('images')
  let width = $state(900)
  let anchor = $state(0)
  let activeId = $state<string | null>(null)
  let direction = $state<'forward' | 'back' | 'reset'>('reset')
  let zoomBox = $state<ZoomBox>(fullZoomBox)
  let animating = $state(false)
  let switchTimer = $state<ReturnType<typeof setTimeout>>()
  onDestroy(() => clearTimeout(switchTimer))
  let layer = $state<HTMLDivElement>()
  const count = (value: number) => value.toLocaleString('en')
  const percentage = (value: number, total: number) =>
    total ? Math.max(0, Math.min(100, (100 * value) / total)) : 0
  const progress = (tile: Tile) =>
    percentage(tile.georeferencedImages, tile.images)

  function tileLabels(tile: (typeof layout)[number]) {
    const width = tile.x1 - tile.x0
    const height = tile.y1 - tile.y0
    const large = width >= 200 && height >= 100
    const showProgress = metric === 'images' && width >= 140 && height >= 86
    const value = count(tile.data[metric])
    const remaining = tile.data.otherCount
    const accessibleName = remaining
      ? `${count(remaining)} other ${remaining === 1 ? 'organization' : 'organizations'}`
      : tile.data.name
    const compact = width < 125 || height < 70
    // Compact tiles use 4px padding and a 14px line height.
    const nameLines = compact
      ? Math.floor((height - 8) / 14)
      : height >= 150
        ? 3
        : 2
    const showName = width >= 46 && nameLines > 0
    return {
      large,
      compact,
      nameLines,
      showProgress,
      accessibleName,
      showOtherCount: width >= 90,
      showName,
      showPlan: width >= 16 && height >= 16,
      canFitPill: height >= 30,
      showCount: showName && height >= 38 && width >= value.length * 8 + 8,
      value: width >= 120 ? `${value} ${metric}` : value
    }
  }

  const groupAt = $derived(
    createTreemapGroups(distribution.organizations, metric)
  )
  const limit = $derived(width < 600 ? 10 : 25)
  const group = $derived(groupAt(anchor, limit))
  let height = $derived(Math.max(380, width * 0.52))
  let layout = $derived(
    treemap<Tile>()
      .size([width, height])
      .paddingInner(5)
      .round(true)(
        hierarchy<Tile>({
          key: 'root',
          id: null,
          name: '',
          plan: null,
          maps: 0,
          images: 0,
          georeferencedImages: 0,
          children: group.tiles
        }).sum((tile) => tile[metric])
      )
      .leaves()
      .filter((tile) => tile.depth > 0)
  )
  let active = $derived(layout.find((tile) => tile.data.key === activeId))
  let tooltipWidth = $derived(Math.min(336, width))
  let tooltipX = $derived(
    active
      ? Math.max(
          tooltipWidth / 2,
          Math.min(width - tooltipWidth / 2, (active.x0 + active.x1) / 2)
        )
      : 0
  )
  let tooltipAbove = $derived(active && active.y0 > height - active.y1)

  function dismiss() {
    activeId = null
  }

  function escape(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      dismiss()
    }
  }

  function switchMetric() {
    clearTimeout(switchTimer)
    switchTimer = prefersReducedMotion.current
      ? undefined
      : setTimeout(() => (switchTimer = undefined), tileDuration)
    anchor = 0
    dismiss()
    direction = 'reset'
    zoomBox = fullZoomBox
  }

  function navigate(next: number | null, move: 'forward' | 'back') {
    if (animating || next === null) return
    // Zoom through the Other tile of the parent at its current size.
    if (move === 'back') anchor = next
    const other = layout.find((tile) => tile.data.otherCount)
    if (other && other.x1 > other.x0 && other.y1 > other.y0) {
      zoomBox = {
        x: other.x0 / width,
        y: other.y0 / height,
        width: (other.x1 - other.x0) / width,
        height: (other.y1 - other.y0) / height
      }
    } else {
      zoomBox = fullZoomBox
    }
    direction = move
    animating = true
    dismiss()
    if (move === 'forward') anchor = next
  }

  async function finishZoom() {
    if (!animating) return
    animating = false
    await tick()
    layer
      ?.querySelector<HTMLButtonElement>(
        direction === 'back' ? '[data-other="true"]' : 'button'
      )
      ?.focus({ preventScroll: true })
  }
</script>

{#snippet tileName(tile: TreemapTile, showCount = true)}
  {tile.name}
  {#if tile.otherCount && showCount}<span
      class="font-normal tabular-nums opacity-70">{count(tile.otherCount)}</span
    >
  {/if}
{/snippet}

{#snippet planPill(plan: OrganizationPlan)}
  {@const details = organizationPlanDetails[plan]}
  <span
    class={[
      'shrink-0 rounded-full px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap border border-white',
      details.class
    ]}>{details.label}</span
  >
{/snippet}

{#snippet planDot(plan: OrganizationPlan)}
  <span
    aria-hidden="true"
    class={[
      'block size-2 rounded-full border border-white',
      organizationPlanDetails[plan].dotClass
    ]}
  ></span>
{/snippet}

<section
  class="flex flex-col gap-4 rounded-xl border border-gray-200 bg-white p-5 font-sans"
  aria-label="Distribution by organization"
>
  <div class="flex flex-wrap items-center gap-2 sm:gap-3">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <h2 class="text-lg font-semibold sm:text-xl">By organization</h2>
      {#if group.previous !== null}
        <button
          type="button"
          class="inline-flex cursor-pointer items-center gap-1 rounded-sm py-1 text-sm font-medium text-gray-600 underline-offset-2 transition-colors enabled:hover:text-pink enabled:hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pink-600 disabled:cursor-default disabled:opacity-50 pointer-coarse:min-h-11"
          aria-label="Back to previous group"
          onclick={() => navigate(group.previous, 'back')}
          disabled={animating}
        >
          <ArrowLeftIcon class="size-4" weight="bold" aria-hidden="true" />
          {width < 500 ? 'Back' : 'Back to previous group'}
        </button>
      {/if}
    </div>
    <SegmentedControl
      class="ml-auto"
      aria-label="Size tiles by"
      items={[
        { value: 'images', label: 'Images', color: 'purple' },
        { value: 'maps', label: 'Maps', color: 'blue' }
      ]}
      disabled={animating}
      bind:value={metric}
      onValueChange={switchMetric}
    />
  </div>
  <div class="relative">
    <div
      bind:clientWidth={width}
      class="relative w-full overflow-hidden rounded-lg"
      style:height={`${height}px`}
    >
      {#key anchor}
        <div
          bind:this={layer}
          class="absolute inset-0"
          in:zoomEnter={{
            box: zoomBox,
            direction,
            reducedMotion: prefersReducedMotion.current
          }}
          out:zoomExit={{
            box: zoomBox,
            direction,
            reducedMotion: prefersReducedMotion.current
          }}
          onintroend={finishZoom}
        >
          {#each layout as tile (tile.data.key)}
            {@const labels = tileLabels(tile)}
            {@const plan = tile.data.plan}
            {@const selected = tile.data.id === selectedOrganizationId}
            {@const accent = tile.data.id
              ? statisticsColors[metric]
              : statisticsColors.neutral}
            <div
              class="absolute has-aria-pressed:z-10"
              style={`left: ${(tile.x0 / width) * 100}%; top: ${tile.y0}px; width: ${((tile.x1 - tile.x0) / width) * 100}%; height: ${tile.y1 - tile.y0}px`}
              animate:moveTile={!!switchTimer}
              in:fade={{
                duration: switchTimer ? 220 : 0,
                delay: switchTimer ? 160 : 0
              }}
              out:fade={{ duration: switchTimer ? 140 : 0 }}
            >
              <Button
                class="group relative size-full min-h-0 overflow-hidden border-0 p-0 text-left focus-visible:outline-none pointer-coarse:min-h-0 pointer-coarse:min-w-0"
                aria-pressed={tile.data.id ? selected : undefined}
                aria-busy={selected && loading ? true : undefined}
                data-other={tile.data.otherCount ? 'true' : undefined}
                disabled={animating}
                aria-label={`${labels.accessibleName}: ${count(tile.data[metric])} ${metric}${metric === 'images' ? `, ${progress(tile.data).toFixed(1)}% georeferenced` : ''}${plan ? ', ' + organizationPlanDetails[plan].label : ''}${tile.data.otherCount ? '. Show more organizations' : selected ? '. Clear statistics filter' : tile.data.id ? '. Filter statistics over time' : '. Show details'}`}
                aria-describedby={activeId === tile.data.key
                  ? tooltipId
                  : undefined}
                onpointerenter={() => {
                  if (!animating) activeId = tile.data.key
                }}
                onpointerleave={(
                  event: PointerEvent & { currentTarget: HTMLButtonElement }
                ) => {
                  if (
                    activeId === tile.data.key &&
                    !event.currentTarget.matches(':focus-visible')
                  )
                    activeId = null
                }}
                onfocus={() => {
                  if (!animating) activeId = tile.data.key
                }}
                onblur={() => {
                  if (activeId === tile.data.key) dismiss()
                }}
                onkeydown={escape}
                onclick={() => {
                  if (tile.data.otherCount)
                    return navigate(group.next, 'forward')
                  if (tile.data.id) {
                    dismiss()
                    onSelectOrganization(selected ? null : tile.data.id)
                  } else {
                    activeId = tile.data.key
                  }
                }}
              >
                <span
                  class={[
                    'pointer-events-none absolute inset-0 motion-safe:transition-colors motion-safe:duration-300',
                    tile.data.id && metric === 'maps'
                      ? 'bg-[color-mix(in_srgb,var(--accent)_15%,white)]'
                      : 'bg-[color-mix(in_srgb,var(--accent)_10%,white)]'
                  ]}
                  style:--accent={accent}
                >
                  <span
                    class={[
                      'absolute inset-y-0 left-0 motion-safe:transition-opacity motion-safe:duration-300',
                      metric === 'maps' && 'opacity-0',
                      tile.data.id
                        ? 'bg-[color-mix(in_srgb,var(--accent)_35%,white)]'
                        : 'bg-[color-mix(in_srgb,var(--accent)_30%,white)]'
                    ]}
                    style:width={progress(tile.data) + '%'}
                    style:--accent={tile.data.id
                      ? statisticsColors.images
                      : statisticsColors.neutral}
                  ></span>
                </span>
                <span
                  class={[
                    'pointer-events-none absolute inset-0 flex flex-col rounded-[inherit] text-xs group-hover:inset-ring-2 group-hover:inset-ring-black/60 group-focus-visible:inset-ring-3 group-focus-visible:inset-ring-black',
                    // Wrap the count outside the clipped tile if the name needs its space.
                    labels.compact
                      ? 'flex-wrap content-start gap-x-2 p-1'
                      : labels.large
                        ? 'p-3'
                        : 'p-1.5'
                  ]}
                >
                  {#if labels.showName}
                    <span
                      class={[
                        'flex w-full shrink-0 items-start',
                        labels.compact ? 'gap-0.5' : 'gap-1.5'
                      ]}
                    >
                      <span
                        class={[
                          'line-clamp-(--name-lines) min-w-0 font-semibold text-ellipsis text-black',
                          labels.compact
                            ? 'text-xs leading-[14px]'
                            : labels.large
                              ? 'text-base leading-5'
                              : 'text-sm leading-4'
                        ]}
                        style:--name-lines={labels.nameLines}
                      >
                        {@render tileName(tile.data, labels.showOtherCount)}
                      </span>
                      {#if plan}
                        <!-- Only expand the dot when there's room after the name. -->
                        <span
                          class={[
                            'flex min-w-2 flex-1 justify-end',
                            labels.canFitPill && '@container/plan'
                          ]}
                        >
                          <span class="mt-1 @min-[5.25rem]/plan:hidden"
                            >{@render planDot(plan)}</span
                          >
                          <span class="hidden @min-[5.25rem]/plan:flex"
                            >{@render planPill(plan)}</span
                          >
                        </span>
                      {/if}
                    </span>
                  {:else if plan && labels.showPlan}
                    <span class="absolute top-1 right-1"
                      >{@render planDot(plan)}</span
                    >
                  {/if}
                  {#if labels.showCount}
                    <span
                      class={[
                        'mt-auto w-full shrink-0 whitespace-nowrap text-gray-800 tabular-nums',
                        labels.large && 'text-base leading-5 font-semibold'
                      ]}
                    >
                      {labels.value}
                    </span>
                  {/if}
                  {#if labels.showProgress}
                    <span class="text-purple-800 tabular-nums"
                      >{progress(tile.data).toFixed(1)}% georeferenced</span
                    >
                  {/if}
                </span>
                {#if selected}
                  <span
                    aria-hidden="true"
                    class={[
                      'pointer-events-none absolute inset-0 rounded-[inherit] border-pink group-hover:border-pink-600',
                      loading
                        ? 'border-4 motion-safe:animate-pulse motion-safe:[animation-duration:900ms]'
                        : 'border-3'
                    ]}
                  ></span>
                {/if}
              </Button>
            </div>
          {/each}
          {#if !group.tiles.length}<p class="p-4 text-sm text-gray-600">
              No {metric} in this snapshot.
            </p>{/if}
        </div>
      {/key}
    </div>
    {#if active && !animating && !switchTimer}
      {@const tile = active.data}
      {@const coverage = progress(tile)}
      <div
        id={tooltipId}
        role="tooltip"
        class="pointer-events-none absolute z-20 flex flex-col gap-2 rounded-lg bg-black p-3 text-sm text-white shadow-lg"
        style:width={`${tooltipWidth}px`}
        style:left={`${tooltipX}px`}
        style:top={`${tooltipAbove ? active.y0 - 8 : active.y1 + 8}px`}
        style:transform={`translate(-50%,${tooltipAbove ? '-100%' : '0'})`}
      >
        <div class="flex items-center justify-between gap-2">
          <strong class="min-w-0 truncate" title={tile.name}
            >{@render tileName(tile)}</strong
          >
          {#if tile.plan}
            {@render planPill(tile.plan)}
          {/if}
        </div>
        <div class="tabular-nums">
          <p>
            <strong>{count(tile.images)}</strong>
            {tile.images === 1 ? 'image' : 'images'}
            <span class="mx-1 text-gray-500">·</span>
            <strong>{count(tile.maps)}</strong>
            {tile.maps === 1 ? 'map' : 'maps'}
          </p>
          {#if tile.images > 0}
            <p
              class="mt-1 flex flex-wrap justify-between gap-x-1 text-gray-200"
            >
              <span>{count(tile.georeferencedImages)} georeferenced</span>
              <span>{coverage.toFixed(1)}%</span>
            </p>
            <div
              class="mt-1 h-1.5 overflow-hidden rounded-full bg-white/20"
              aria-hidden="true"
            >
              <div
                class="h-full rounded-full"
                style:background-color={statisticsColors.georeferencedImages}
                style:width={coverage + '%'}
              ></div>
            </div>
          {/if}
        </div>
        {#if tile.otherCount}
          <span class="text-xs text-gray-300"
            >Select to see more organizations</span
          >
        {/if}
      </div>
    {/if}
  </div>
</section>
