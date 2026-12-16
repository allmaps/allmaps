<script lang="ts">
  import TableMetric from '$lib/components/TableMetric.svelte'
  import DataTable from '$lib/components/DataTable.svelte'
  import { SegmentedControl } from '@allmaps/ui/segmented-control'
  import ImageIcon from 'phosphor-svelte/lib/ImageIcon'
  import StackIcon from 'phosphor-svelte/lib/StackIcon'
  import LinkSimpleIcon from 'phosphor-svelte/lib/LinkSimpleIcon'
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon'
  import LinkDomainDialog from './LinkDomainDialog.svelte'
  import type { StatisticsScope } from '$lib/types.js'
  import {
    domainDirectory,
    domainTableState,
    domainTableQuery,
    type DomainSort
  } from '$lib/domains.js'
  import { routes } from '$lib/routes.js'
  import { columnMaxima, directoryPage } from '$lib/table.js'
  import {
    directoryDetail,
    directoryQuery,
    navigateDirectory
  } from '$lib/directory-navigation.js'
  import type { PageProps } from './$types'

  let { data }: PageProps = $props()

  const metricsByKind = {
    image: [
      {
        field: 'images',
        label: 'Images',
        width: 'max-md:w-[28.5%]'
      },
      {
        field: 'maps',
        label: 'Maps',
        width: 'max-md:w-[28.5%]'
      },
      {
        field: 'georeferencedPercentage',
        label: 'Georeferenced',
        shortLabel: 'Georef. %',
        width: 'w-[43%] md:w-40 lg:w-48'
      }
    ],
    manifest: [
      {
        field: 'manifests',
        label: 'Manifests',
        width: 'max-md:w-1/3'
      }
    ]
  } as const
  const format = new Intl.NumberFormat('en').format

  const table = $derived(domainTableState(directoryQuery()))
  const { kind, link, searchValue, sortBy, sortDir, index } = $derived(table)
  let selectedDomain = $state<string | null>(null)
  let domains = $derived(data.domains ?? [])

  function linked(domain: string, organization: StatisticsScope) {
    domains = domains.map((row) =>
      row.domain === domain ? { ...row, organization } : row
    )
  }

  const metrics = $derived(metricsByKind[kind])
  const textWidth = $derived(
    kind === 'image' ? 'w-1/2 md:w-[26%]' : 'max-md:w-1/3'
  )
  const columns = $derived([
    { sort: 'domain', label: 'Domain', width: textWidth },
    { sort: 'organization', label: 'Organization', width: textWidth },
    ...metrics.map((metric) => ({
      ...metric,
      sort: metric.field,
      numeric: true
    }))
  ] as const)
  const { rows, counts } = $derived(
    domainDirectory(domains, kind, searchValue, link, sortBy, sortDir)
  )
  const { offset, visible } = $derived(directoryPage(rows, index))
  const maxima = $derived(
    columnMaxima(rows, columns, (row, field) => row[field])
  )

  function update(changes: Partial<typeof table>) {
    navigateDirectory(
      '/domains',
      domainTableQuery(table, changes),
      changes.searchValue !== undefined
    )
  }

  function orderBy(field: DomainSort) {
    const descending =
      sortBy === field
        ? sortDir === 'asc'
        : field !== 'organization' && field !== 'domain'
    update({ sortBy: field, sortDir: descending ? 'desc' : 'asc' })
  }
</script>

<div class="mx-auto max-w-7xl px-4 py-8 font-sans">
  <DataTable
    title="Domains"
    label={kind === 'image' ? 'Image domains' : 'Manifest domains'}
    stacked
    {columns}
    {searchValue}
    placeholder="Domain or organization"
    onsearch={(value) => update({ searchValue: value })}
    {sortBy}
    {sortDir}
    onsort={orderBy}
    {offset}
    count={visible.length}
    total={rows.length}
    onpagechange={(index) => update({ index })}
    empty={data.domains
      ? 'No matching domains'
      : 'Domains will appear after the first daily snapshot.'}
  >
    {#snippet actions()}
      <SegmentedControl
        aria-label="Group by domain"
        class="[&>button]:px-2 [&>button]:py-1 max-sm:[&>button]:px-1 pointer-coarse:[&>button]:px-1"
        items={[
          { value: 'image', label: 'Image domains' },
          { value: 'manifest', label: 'Manifest domains' }
        ]}
        value={kind}
        onValueChange={(kind) => update({ kind })}
      >
        {#snippet children({ value, label })}
          {@const Icon = value === 'image' ? ImageIcon : StackIcon}
          <span class="inline-flex items-center gap-2" title={label}>
            <Icon class="size-6 p-0.5" aria-hidden="true" />
            <span class="max-sm:sr-only pointer-coarse:sr-only">{label}</span>
          </span>
        {/snippet}
      </SegmentedControl>
    {/snippet}
    {#snippet filters()}
      <SegmentedControl
        aria-label="Organization link"
        class="max-sm:[&>button]:px-1 max-sm:[&>button]:whitespace-normal"
        items={[
          { value: 'all', label: 'All' },
          { value: 'linked', label: 'Linked' },
          { value: 'unlinked', label: 'Unlinked' }
        ]}
        value={link}
        onValueChange={(link) => update({ link })}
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
    {/snippet}
    {#each visible as row (row.domain)}
      <tr
        class="hover:bg-gray-50 max-md:grid max-md:grid-cols-3 max-md:gap-y-1 max-md:px-3 max-md:py-3"
      >
        <th
          scope="row"
          class="col-span-3 font-medium wrap-anywhere md:px-3 md:py-4 lg:px-5"
          >{row.domain}</th
        >
        <td class="col-span-3 md:px-3 md:py-4 lg:px-5">
          {#if row.organization}
            <a
              class="flex items-center gap-2 wrap-anywhere underline-offset-2 hover:underline"
              href={directoryDetail(
                routes.organization(row.organization.id),
                '/domains'
              )}
            >
              <LinkSimpleIcon
                size={16}
                weight="bold"
                class="shrink-0 text-green-700"
                aria-hidden="true"
              />
              {row.organization.name}
            </a>
          {:else}
            <button
              type="button"
              class="inline-flex min-h-8 cursor-pointer items-center gap-2 rounded-md text-left font-medium text-gray-600 hover:text-pink-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pink"
              aria-haspopup="dialog"
              aria-label={`Link organization to ${row.domain}`}
              onclick={() => (selectedDomain = row.domain)}
            >
              <PlusIcon size={16} weight="bold" aria-hidden="true" /> Link organization
            </button>
          {/if}
        </td>
        {#each metrics as { field, label } (field)}
          <td
            class={[
              'text-center tabular-nums max-md:py-1 md:px-3 md:py-4 md:text-right lg:px-5',
              kind === 'manifest' &&
                'col-span-3 max-md:flex max-md:justify-between'
            ]}
          >
            <span
              class="block text-xs text-gray-600 md:hidden"
              aria-hidden="true"
              >{field === 'georeferencedPercentage' ? 'Georef.' : label}</span
            >
            <TableMetric
              {field}
              value={row[field]}
              maximum={field === 'manifests' && sortBy !== field
                ? undefined
                : maxima[field]}
            />
          </td>
        {/each}
      </tr>
    {/each}
  </DataTable>
  {#if selectedDomain}
    <LinkDomainDialog
      domain={selectedDomain}
      canCreate={data.isAdmin}
      onlinked={linked}
      onclose={() => (selectedDomain = null)}
    />
  {/if}
</div>
