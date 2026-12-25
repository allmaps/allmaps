<script lang="ts">
  import { statisticsColors } from '$lib/colors.js'
  import { scaleLinear } from 'd3-scale'
  import { line } from 'd3-shape'
  import type { MapTrend, Statistics } from '$lib/types.js'

  let {
    statistics,
    mapTrend
  }: {
    statistics: Statistics
    mapTrend: MapTrend
  } = $props()

  const count = (value: number) => value.toLocaleString('en')
  const dailyAverage = (value: number) =>
    value > 0 && value < 0.1
      ? '<0.1'
      : value.toLocaleString('en', { maximumFractionDigits: 1 })

  const trend = $derived.by(() => {
    const { points, kind } = mapTrend
    const first = points[0]
    const last = points.at(-1)
    if (!first || !last || first.day === last.day) return null

    const totals = points.map(({ maps }) => maps)
    const x = scaleLinear()
      .domain([Date.parse(first.day), Date.parse(last.day)])
      .range([2, 238])
    const y = scaleLinear()
      .domain([Math.min(...totals), Math.max(...totals)])
      .range([25, 3])
    const path = line<MapTrend['points'][number]>()
      .x(({ day }) => x(Date.parse(day)))
      .y(({ maps }) => y(maps))(points)
    return {
      path,
      label:
        kind === 'totals'
          ? `Recorded map totals in the last 30 days, from ${count(first.maps)} to ${count(last.maps)}`
          : `Cumulative additions in the last 30 days, ${count(last.maps)} maps added`
    }
  })

  const coverageCards = $derived([
    {
      label: 'Images',
      value: statistics.images,
      accent: statisticsColors.images,
      coverage: statistics.georeferencedPercentage,
      caption: 'georeferenced'
    },
    {
      label: 'Manifests',
      value: statistics.manifests,
      accent: statisticsColors.manifests,
      coverage: statistics.images
        ? (100 * (statistics.images - statistics.imagesWithoutManifest)) /
          statistics.images
        : null,
      caption: 'of images with a manifest'
    }
  ])
</script>

{#snippet total(label: string, value: number)}
  <h2 class="text-sm font-medium text-gray-800">{label}</h2>
  <p
    class="mt-2 text-3xl font-bold tracking-tight tabular-nums text-[color:oklch(from_var(--accent)_min(l,0.625)_c_h)] sm:text-4xl"
  >
    {count(value)}
  </p>
{/snippet}

<section
  class="grid grid-cols-2 gap-3 font-sans sm:gap-4 md:grid-cols-3"
  aria-label="Current statistics"
>
  <div
    class="col-span-2 min-w-0 rounded-xl border-2 border-(--accent) bg-[color-mix(in_srgb,var(--accent)_8%,white)] p-4 sm:p-5 md:col-span-1"
    style:--accent={statisticsColors.maps}
  >
    {@render total('Maps', statistics.maps)}
    {#if trend}
      <svg
        class="mt-3 h-7 w-full"
        viewBox="0 0 240 28"
        preserveAspectRatio="none"
        role="img"
        aria-label={trend.label}
      >
        <title>{trend.label}</title>
        <path
          d={trend.path ?? ''}
          fill="none"
          stroke="currentColor"
          class="text-[color:oklch(from_var(--accent)_min(l,0.625)_c_h)]"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
        />
      </svg>
    {/if}
    {#if mapTrend.averageAddedPerDay !== null}
      <p class="mt-2 text-xs tabular-nums text-gray-700">
        {count(mapTrend.mapsAdded)} added in the last 30 days ·
        <span class="whitespace-nowrap"
          >{dailyAverage(mapTrend.averageAddedPerDay)} per day</span
        >
      </p>
    {/if}
  </div>
  {#each coverageCards as card (card.label)}
    <div
      class="min-w-0 rounded-xl border-2 border-(--accent) bg-[color-mix(in_srgb,var(--accent)_8%,white)] p-4 sm:p-5"
      style:--accent={card.accent}
    >
      {@render total(card.label, card.value)}
      {#if card.coverage !== null}
        <div class="mt-3 flex h-7 items-end" aria-hidden="true">
          <div
            class="h-2 w-full overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--accent)_22%,white)]"
          >
            <div
              class="h-full rounded-full bg-(--accent)"
              style:width={`${card.coverage}%`}
            ></div>
          </div>
        </div>
        <p class="mt-2 text-xs tabular-nums text-gray-700">
          {card.coverage.toFixed(1)}% {card.caption}
        </p>
      {:else}
        <p class="mt-3 text-xs text-gray-700">No images</p>
      {/if}
    </div>
  {/each}
</section>
