<script lang="ts">
  import { DatePicker } from '@allmaps/ui/date-picker'
  import XIcon from 'phosphor-svelte/lib/XIcon'
  import { tick } from 'svelte'
  import { goto } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import { statisticsPath } from '$lib/routes.js'
  import AppSelect from './AppSelect.svelte'
  import { statisticsPeriods } from '$lib/statistics-periods.js'
  import { chartSeries, type ChartSelection } from '$lib/statistics-chart.js'
  import StatisticsChart from './StatisticsChart.svelte'
  import type { StatisticsHistory, StatisticsScope } from '$lib/types.js'

  let {
    history,
    organization,
    onClearOrganization
  }: {
    history: StatisticsHistory
    organization: StatisticsScope | null
    onClearOrganization?: () => void
  } = $props()
  const selectClass = 'gap-1 px-2 @min-[57rem]:gap-2 @min-[57rem]:px-3'
  let form: HTMLFormElement
  let from = $derived(history.from)
  let through = $derived(history.through)
  let period = $derived(history.period ?? 'custom')
  const reversedRange = $derived(
    period === 'custom' && !!through && from > through
  )
  let grouping = $derived(history.grouping ?? history.interval)
  let view = $derived<NonNullable<StatisticsHistory['view']>>(
    page.url.searchParams.get('view') === 'cumulative' ? 'cumulative' : 'period'
  )
  const chartHistory = $derived({ ...history, view })

  const series = $derived(chartSeries(history.periods))
  let selection = $state<ChartSelection>()

  function changeView(next: NonNullable<StatisticsHistory['view']>) {
    const path = statisticsPath(
      page.url,
      'view',
      next === 'period' ? null : next
    )
    void goto(resolve(path), {
      keepFocus: true,
      noScroll: true
    })
  }

  function customRange() {
    period = 'custom'
    void submit()
  }

  async function submit() {
    // Let UI SDK update the hidden form fields before SvelteKit reads them.
    await tick()
    if (reversedRange || (period === 'custom' && !form.checkValidity())) return
    form.requestSubmit()
  }
</script>

<section
  class="space-y-5 rounded-xl border border-gray-200 bg-white p-5 font-sans"
  aria-label="Statistics over time"
>
  <div class="@container">
    <div class="flex items-center gap-1">
      <h2 class="min-w-0 text-xl font-semibold" aria-live="polite">
        Statistics over time
        {#if organization}
          <span class="ml-1 font-normal wrap-anywhere text-gray-700"
            >{organization.name}</span
          >
        {/if}
      </h2>
      {#if organization && onClearOrganization}
        <button
          type="button"
          class="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-gray-700 hover:bg-gray-100 hover:text-pink focus-visible:outline-pink-600"
          aria-label="Show statistics for all of Allmaps"
          title="Show statistics for all of Allmaps"
          onclick={onClearOrganization}
        >
          <XIcon class="size-4" weight="bold" aria-hidden="true" />
        </button>
      {/if}
    </div>
    <form
      bind:this={form}
      method="GET"
      novalidate={period !== 'custom'}
      data-sveltekit-noscroll
      data-sveltekit-keepfocus
      class="-mx-1 mt-3 -mb-1 flex items-end gap-1.5 overflow-x-auto p-1 text-sm @min-[47rem]:gap-3"
    >
      {#if organization}
        <input
          type="hidden"
          name={onClearOrganization ? 'historyOrganization' : 'organization'}
          value={organization.id}
        />
      {/if}
      <div class="flex min-w-33 flex-[1.5] flex-col gap-1">
        <label for="history-period">Period</label>
        <AppSelect
          id="history-period"
          class={selectClass}
          name="period"
          items={statisticsPeriods}
          bind:value={period}
          onchange={(next) => {
            if (next !== 'custom') void submit()
          }}
        />
      </div>
      <div class="flex min-w-32 flex-1 flex-col gap-1">
        <label for="history-from">From</label>
        <DatePicker
          id="history-from"
          name="from"
          locale="en-GB"
          timeZone="UTC"
          onValueChange={customRange}
          bind:value={from}
          required
        />
      </div>
      <div class="flex min-w-32 flex-1 flex-col gap-1">
        <label for="history-through">Through</label>
        <DatePicker
          id="history-through"
          name="through"
          locale="en-GB"
          timeZone="UTC"
          onValueChange={customRange}
          bind:value={through}
          required
        />
      </div>
      <div class="flex min-w-22 flex-[0.8] flex-col gap-1">
        <label for="history-interval">Group by</label>
        <AppSelect
          id="history-interval"
          class={selectClass}
          name="interval"
          bind:value={grouping}
          onchange={submit}
          items={[
            { value: 'auto', label: 'Auto' },
            { value: 'day', label: 'Day' },
            { value: 'week', label: 'Week' },
            { value: 'month', label: 'Month' },
            { value: 'year', label: 'Year' }
          ]}
        />
      </div>
      <div class="flex min-w-29 flex-1 flex-col gap-1">
        <label for="history-view">Display</label>
        <AppSelect
          id="history-view"
          class={selectClass}
          name="view"
          bind:value={view}
          onchange={changeView}
          items={[
            { value: 'period', label: 'Per period' },
            { value: 'cumulative', label: 'Cumulative' }
          ]}
        />
      </div>
    </form>
    {#if reversedRange}
      <p role="alert" class="mt-2 text-sm text-destructive">
        The end date must be on or after the start date.
      </p>
    {/if}
  </div>
  {#each series.keys() as index (index)}
    <div class="border-t border-gray-200 pt-5">
      <StatisticsChart
        history={chartHistory}
        {series}
        chartIndex={index}
        bind:selection
      />
    </div>
  {/each}
</section>
