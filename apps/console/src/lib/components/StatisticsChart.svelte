<script lang="ts">
  import { scaleBand, scaleLinear, scaleUtc } from 'd3-scale'
  import { area, line } from 'd3-shape'
  import { fade } from 'svelte/transition'
  import { prefersReducedMotion } from 'svelte/motion'
  import {
    dateTicks,
    periodLabel,
    type ChartSelection,
    type ChartSeries
  } from '$lib/statistics-chart.js'
  import type { StatisticsHistory } from '$lib/types.js'

  let {
    history,
    series,
    chartIndex,
    selection = $bindable()
  }: {
    history: StatisticsHistory
    series: ChartSeries[]
    chartIndex: number
    selection?: ChartSelection
  } = $props()

  const chart = $derived(series[chartIndex])
  const cumulative = $derived(history.view === 'cumulative')
  const values = $derived(
    chart.points.map((point) => (cumulative ? point.cumulative : point.value))
  )
  const count = new Intl.NumberFormat('en').format
  const compact = new Intl.NumberFormat('en', { notation: 'compact' }).format
  let width = $state(520)
  const height = 200
  const margin = { top: 16, right: 38, bottom: 32, left: 48 }
  const baseline = $derived(height - margin.bottom)
  const dates = $derived(history.periods.map((row) => new Date(row.period)))
  const bars = $derived(
    scaleBand<string>()
      .domain(history.periods.map((row) => row.period))
      .range([margin.left, width - margin.right])
      .padding(0.3)
  )
  const positions = $derived.by(() => {
    if (!cumulative || dates.length < 2) {
      return history.periods.map(
        (row) => bars(row.period)! + bars.bandwidth() / 2
      )
    }
    const x = scaleUtc()
      .domain([dates[0], dates[dates.length - 1]])
      .range([margin.left, width - margin.right])
    return dates.map((date) => x(date))
  })
  const ticks = $derived(dateTicks(dates, positions, history.interval, width))
  const y = $derived(
    scaleLinear()
      .domain([0, Math.max(1, ...values)])
      .nice(4)
      .range([baseline, margin.top])
  )
  const path = $derived(
    line<number>()
      .x((_, index) => positions[index])
      .y(y)(values)
  )
  const fill = $derived(
    area<number>()
      .x((_, index) => positions[index])
      .y0(baseline)
      .y1(y)(values)
  )

  function barPath(index: number, value: number) {
    const barWidth = Math.min(48, bars.bandwidth())
    const left = positions[index] - barWidth / 2
    const top = y(value)
    const radius = Math.min(4, barWidth / 2, baseline - top)
    return `M${left},${baseline} V${top + radius} q0,-${radius} ${radius},-${radius}
      h${barWidth - 2 * radius} q${radius},0 ${radius},${radius} V${baseline} Z`
  }

  const active = $derived(
    selection && selection.index < values.length ? selection.index : undefined
  )
  const inspecting = $derived(
    selection?.chart === chartIndex && active !== undefined
  )
  const current = $derived(active ?? values.length - 1)
  const label = $derived(
    values.length ? periodLabel(history.periods[current].period, history) : ''
  )
  const description = $derived(
    series
      .map(({ title, points }) => {
        const point = points[current]
        if (!point) return ''
        const total = cumulative
          ? count(point.cumulative) + ' cumulative, '
          : ''
        return `${title} ${total}${count(point.value)} this ${history.interval}`
      })
      .join('. ')
  )

  function select(index: number) {
    if (!inspecting || active !== index)
      selection = { chart: chartIndex, index }
  }

  function inspect(event: PointerEvent & { currentTarget: HTMLDivElement }) {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left
    let index = 0
    while (
      index < positions.length - 1 &&
      x >= (positions[index] + positions[index + 1]) / 2
    ) {
      index++
    }
    select(index)
  }

  function dismiss() {
    if (selection?.chart === chartIndex) selection = undefined
  }

  function navigate(event: KeyboardEvent) {
    const last = values.length - 1
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        select(Math.max(0, current - 1))
        break
      case 'ArrowRight':
      case 'ArrowUp':
        select(Math.min(last, current + 1))
        break
      case 'Home':
        select(0)
        break
      case 'End':
        select(last)
        break
      case 'Escape':
        dismiss()
        break
      default:
        return
    }
    event.preventDefault()
  }
</script>

<figure class="min-w-0">
  <figcaption class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
    <span class="font-semibold">{chart.title}</span>
    <span class="text-sm tabular-nums text-gray-600"
      >{count(chart.total)} in selection</span
    >
  </figcaption>
  <div class="relative mt-2 grid" bind:clientWidth={width}>
    {#key `${history.from}:${history.through}:${history.interval}:${history.view ?? 'period'}`}
      {#if values.length}
        <svg
          in:fade={{ duration: prefersReducedMotion.current ? 0 : 220 }}
          out:fade={{ duration: prefersReducedMotion.current ? 0 : 120 }}
          viewBox={`0 0 ${width} ${height}`}
          class="col-start-1 row-start-1 w-full text-[13px] tabular-nums"
          role="img"
          aria-label={`${chart.title}${cumulative ? ' cumulative within the selection' : ''} per ${history.interval}, from ${history.from} through ${history.through}. ${count(chart.total)} in this selection.`}
        >
          {#each y.ticks(4).filter(Number.isInteger) as tick (tick)}
            <line
              x1={margin.left}
              x2={width - margin.right}
              y1={y(tick)}
              y2={y(tick)}
              class={tick ? 'stroke-gray-200' : 'stroke-gray-400'}
              stroke-dasharray={tick ? '3 4' : undefined}
            />
            <text
              x={margin.left - 10}
              y={y(tick)}
              dy="0.35em"
              text-anchor="end"
              class="fill-gray-600">{compact(tick)}</text
            >
          {/each}
          {#each ticks as tick (tick.index)}
            <text
              x={tick.x}
              y={height - 10}
              text-anchor="middle"
              class={[
                'transition-colors duration-150 ease-out motion-reduce:transition-none',
                active === tick.index
                  ? 'fill-black font-medium'
                  : 'fill-gray-600'
              ]}>{tick.label}</text
            >
          {/each}
          {#if cumulative}
            <path d={fill ?? ''} fill={chart.color} fill-opacity="0.13" />
            <path
              d={path ?? ''}
              fill="none"
              stroke={chart.color}
              stroke-width="3"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            {#if active !== undefined || values.length === 1}
              <line
                x1={positions[current]}
                x2={positions[current]}
                y1={margin.top}
                y2={baseline}
                class="stroke-gray-400"
                stroke-dasharray="3 3"
              />
              <circle
                cx={positions[current]}
                cy={y(values[current])}
                r="5.5"
                fill={chart.color}
                stroke="white"
                stroke-width="2"
              />
            {/if}
          {:else}
            {#if active !== undefined}
              <rect
                x={positions[active] - bars.step() / 2}
                y={margin.top}
                width={bars.step()}
                height={baseline - margin.top}
                fill={chart.color}
                fill-opacity="0.12"
                rx="4"
              />
            {/if}
            {#each values as value, index (history.periods[index].period)}
              <path
                d={barPath(index, value)}
                class="transition-[fill-opacity] duration-150 ease-out motion-reduce:transition-none"
                fill={chart.color}
                fill-opacity={active === undefined || index === active
                  ? 1
                  : 0.5}
              />
            {/each}
          {/if}
        </svg>
      {:else}
        <p
          class="col-start-1 row-start-1 py-12 text-center text-sm text-gray-500"
        >
          No statistics for this selection.
        </p>
      {/if}
    {/key}
    {#if values.length}
      <div
        role="slider"
        tabindex="0"
        aria-label={chart.title + ' by ' + history.interval}
        aria-valuemin="1"
        aria-valuemax={values.length}
        aria-valuenow={current + 1}
        aria-valuetext={label + '. ' + description}
        class="absolute inset-0 cursor-crosshair touch-pan-y rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pink-600"
        onpointerdown={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          inspect(event)
        }}
        onpointermove={inspect}
        onpointerleave={(event) => {
          if (event.pointerType !== 'touch') dismiss()
        }}
        onpointercancel={dismiss}
        onfocus={() => select(active ?? 0)}
        onblur={dismiss}
        onkeydown={navigate}
      ></div>
      {#if inspecting}
        {@const right = positions[current] < width / 2}
        {@const compactLayout = width < 720}
        <div
          role="tooltip"
          class={[
            'pointer-events-none absolute z-20 w-max rounded-lg bg-black p-3 text-sm text-white shadow-lg',
            compactLayout
              ? 'bottom-full left-1/2 max-w-full -translate-x-1/2'
              : 'top-2 max-w-[48%]'
          ]}
          style:left={!compactLayout && right
            ? positions[current] + 14 + 'px'
            : undefined}
          style:right={!compactLayout && !right
            ? width - positions[current] + 14 + 'px'
            : undefined}
        >
          <strong>{label}</strong>
          <div
            class="mt-1 grid grid-cols-[auto_auto] items-baseline gap-x-4 gap-y-1 tabular-nums"
          >
            {#each series as item (item.title)}
              {@const point = item.points[current]}
              <span class="flex items-center gap-2">
                <span
                  class="size-2 shrink-0 rounded-full"
                  style:background-color={item.color}
                ></span>
                {item.title}
              </span>
              <span class="text-end font-medium">
                {count(cumulative ? point.cumulative : point.value)}
                {#if cumulative}
                  <span class="inline-block text-xs text-gray-300"
                    >(+{count(point.value)})</span
                  >
                {/if}
              </span>
            {/each}
          </div>
        </div>
      {/if}
    {/if}
  </div>
</figure>
