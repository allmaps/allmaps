<script lang="ts">
  import { goto } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import { statisticsPath } from '$lib/routes.js'
  import StatisticsCards from '$lib/components/StatisticsCards.svelte'
  import StatisticsTreemap from '$lib/components/StatisticsTreemap.svelte'
  import StatisticsHistory from '$lib/components/StatisticsHistory.svelte'
  import StatisticsScopePicker from '$lib/components/StatisticsScopePicker.svelte'
  import Profile from '$lib/components/Profile.svelte'
  import MapImport from '$lib/components/MapImport.svelte'

  import type { PageProps } from './$types.js'

  let { data }: PageProps = $props()

  const user = $derived(data.session?.user)

  function selectHistoryOrganization(id: string | null) {
    void goto(resolve(statisticsPath(page.url, 'historyOrganization', id)), {
      noScroll: true,
      keepFocus: true
    })
  }
</script>

<div class="mx-auto max-w-5xl px-4 py-12 sm:px-6">
  {#if !user}
    <div class="flex items-center justify-center min-h-[60vh]">
      <p
        class="rounded-xl border border-gray-200 bg-white px-6 py-4 text-center font-sans text-black"
      >
        Sign in using the menu in the top right.
      </p>
    </div>
  {:else if data.profile && !data.canViewOrganizations}
    <Profile user={data.profile} />
  {:else}
    <div class="space-y-5">
      {#if data.dashboard}
        {@const dashboard = data.dashboard}
        <section class="space-y-5" aria-labelledby="statistics-title">
          <div class="flex flex-wrap items-center justify-between gap-4">
            <h1 id="statistics-title" class="text-3xl font-semibold">
              Statistics
            </h1>
            <StatisticsScopePicker
              organizations={dashboard.organizations}
              organization={dashboard.organization}
              canViewGlobal={data.canViewGlobalStatistics}
            />
          </div>
          {#if dashboard.snapshot}
            <StatisticsCards
              statistics={dashboard.snapshot.statistics}
              mapTrend={dashboard.snapshot.mapTrend}
            />
            {#if dashboard.snapshot.distribution}
              <StatisticsTreemap
                distribution={dashboard.snapshot.distribution}
                selectedOrganizationId={dashboard.historyOrganization?.id}
                onSelectOrganization={selectHistoryOrganization}
              />
            {/if}
            <StatisticsHistory
              history={dashboard.snapshot.history}
              organization={dashboard.historyOrganization}
              onClearOrganization={dashboard.snapshot.distribution
                ? () => selectHistoryOrganization(null)
                : undefined}
            />
          {:else}
            <p class="text-gray-600">
              Statistics will appear after the first daily snapshot.
            </p>
          {/if}
        </section>
      {:else if data.statisticsUnavailable}
        <p class="font-sans text-gray-600">
          Statistics are unavailable on the connected API.
        </p>
      {/if}

      {#if data.canImportFromAnyDomain}
        <MapImport
          allowAnnotations={data.isAdmin}
          annotationsBaseUrl={data.env.PUBLIC_ANNOTATIONS_BASE_URL}
          viewerBaseUrl={data.env.PUBLIC_VIEWER_BASE_URL}
        />
      {/if}
    </div>
  {/if}
</div>
