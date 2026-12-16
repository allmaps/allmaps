<script lang="ts" generics="Row extends { id: string }, Sort extends string">
  import { isOrganizationPlan } from '@allmaps/api-shared/tiers'
  import OrganizationPlanPill from './OrganizationPlanPill.svelte'
  import AppSelect from './AppSelect.svelte'
  import DataTable from './DataTable.svelte'
  import { pushState, replaceState } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import {
    columnMaxima,
    directoryPage,
    filterDirectory,
    searchDirectory,
    sortDirectory,
    tableQuery,
    tableState,
    type Directory,
    type TableColumn,
    type TableState
  } from '$lib/table.js'
  import type { Snippet } from 'svelte'

  let {
    path,
    title,
    actions,
    directory,
    rows,
    minWidth,
    columns,
    children
  }: {
    path: '/users' | '/organizations'
    title: string
    actions?: Snippet
    directory: Directory<Row, Sort>
    rows: Row[]
    minWidth: string
    columns: TableColumn<Sort>[]
    children: Snippet<
      [
        Row,
        {
          maxima: Partial<Record<Sort, number>>
          filters: Record<string, string>
        }
      ]
    >
  } = $props()

  const label = $derived(path === '/users' ? 'Users' : 'Organizations')
  const formatCount = new Intl.NumberFormat('en').format
  const table = $derived(
    tableState(
      page.state.directoryQuery ?? page.url.search,
      directory.order,
      directory.filters
    )
  )
  const { sortBy, sortDir, searchValue } = $derived(table)
  const searched = $derived(
    searchDirectory(rows, searchValue, directory.searchValues)
  )
  const { matches, counts } = $derived(
    filterDirectory(searched, directory.filters, table.filters)
  )
  const sorted = $derived(
    sortDirectory(matches, directory.order[sortBy], sortDir)
  )
  const maxima = $derived(
    columnMaxima(matches, columns, (row, field) => directory.order[field](row))
  )
  const { visible, offset } = $derived(directoryPage(sorted, table.index))

  function update(changes: Partial<TableState<Sort>>) {
    const query = tableQuery({ ...table, index: 0, ...changes })
    const url = resolve(query ? (`${path}?${query}` as const) : path)
    const state = { directoryQuery: query }
    if (changes.searchValue !== undefined) replaceState(url, state)
    else pushState(url, state)
  }

  function sort(field: Sort) {
    const descending =
      sortBy === field
        ? sortDir === 'asc'
        : columns.find((column) => column.sort === field)?.numeric
    update({ sortBy: field, sortDir: descending ? 'desc' : 'asc' })
  }
</script>

<DataTable
  {title}
  {label}
  {actions}
  {columns}
  {minWidth}
  {searchValue}
  placeholder={'Search ' + label.toLowerCase()}
  onsearch={(value) => update({ searchValue: value })}
  {sortBy}
  {sortDir}
  onsort={sort}
  {offset}
  count={visible.length}
  total={matches.length}
  onpagechange={(index) => update({ index })}
  empty={'No ' + label.toLowerCase() + ' found'}
>
  {#snippet filters()}
    <div class="flex flex-col gap-3 sm:flex-row">
      {#each directory.filters as filter (filter.key)}
        <AppSelect
          aria-label={filter.label}
          class={filter.key === 'organization'
            ? 'w-full sm:w-72'
            : 'w-full sm:w-44'}
          items={filter.items}
          value={table.filters[filter.key] ?? 'all'}
          onchange={(value) =>
            update({ filters: { ...table.filters, [filter.key]: value } })}
        >
          {#snippet itemContent(value, label)}
            {#if isOrganizationPlan(value)}
              <OrganizationPlanPill plan={value} />
            {:else}
              {label}
            {/if}
          {/snippet}
          {#snippet itemSuffix(value)}
            <span class="text-xs tabular-nums text-gray-600"
              >{formatCount(counts[filter.key][value])}</span
            >
          {/snippet}
        </AppSelect>
      {/each}
    </div>
  {/snippet}
  {#each visible as row (row.id)}
    {@render children(row, { maxima, filters: table.filters })}
  {/each}
</DataTable>
