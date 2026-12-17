<script lang="ts" generics="Sort extends string">
  import { Pagination } from '@allmaps/ui/pagination'
  import ArrowDownIcon from 'phosphor-svelte/lib/ArrowDownIcon'
  import ArrowsDownUpIcon from 'phosphor-svelte/lib/ArrowsDownUpIcon'
  import ArrowUpIcon from 'phosphor-svelte/lib/ArrowUpIcon'
  import { PAGE_SIZE, type TableColumn } from '$lib/table.js'
  import SearchFilter from './SearchFilter.svelte'
  import type { SortDirection } from '@allmaps/api-shared/ordering'
  import type { Snippet } from 'svelte'

  let {
    title,
    label,
    actions,
    filters,
    columns,
    minWidth,
    searchValue,
    placeholder,
    onsearch,
    sortBy,
    sortDir,
    onsort,
    offset,
    count,
    total,
    onpagechange,
    empty,
    children
  }: {
    title: string
    label: string
    actions?: Snippet
    filters?: Snippet
    columns: readonly TableColumn<Sort>[]
    minWidth: string
    searchValue: string
    placeholder: string
    onsearch: (value: string) => void
    sortBy: Sort
    sortDir: SortDirection
    onsort: (sort: Sort) => void
    offset: number
    count: number
    total: number
    onpagechange: (index: number) => void
    empty: string
    children: Snippet
  } = $props()

  const format = new Intl.NumberFormat('en').format
  const currentPage = $derived(offset / PAGE_SIZE)
</script>

<div
  class="mb-5 flex min-h-(--allmaps-ui-control-height) flex-wrap items-center justify-between gap-3 pointer-coarse:min-h-11"
>
  <h1 class="font-sans text-xl font-medium text-black sm:text-2xl">{title}</h1>
  {@render actions?.()}
</div>

<div
  class="@container overflow-hidden rounded-xl border border-gray-200 bg-white font-sans text-sm"
>
  <div
    class="flex flex-col gap-3 p-3 sm:px-5 sm:py-4 md:flex-row md:items-center md:justify-between"
  >
    <SearchFilter value={searchValue} {placeholder} {onsearch} />
    {@render filters?.()}
  </div>

  <div class="isolate overflow-x-auto scroll-ps-36">
    <table
      class={['w-full table-fixed text-left', minWidth]}
      aria-label={label}
    >
      <thead class="text-gray-700">
        <tr class="border-y border-t-gray-100 border-b-gray-200 bg-white">
          {#each columns as column (column.sort)}
            {@const active = column.sort === sortBy}
            {@const SortIcon = !active
              ? ArrowsDownUpIcon
              : sortDir === 'asc'
                ? ArrowUpIcon
                : ArrowDownIcon}
            <th
              scope="col"
              aria-sort={active
                ? sortDir === 'asc'
                  ? 'ascending'
                  : 'descending'
                : undefined}
              class={[
                'font-medium',
                column.width,
                column.numeric ? 'px-2' : 'px-3 @lg:px-4'
              ]}
            >
              <button
                type="button"
                class={[
                  'flex min-h-11 w-full cursor-pointer items-center gap-1 hover:text-gray-900',
                  column.numeric && 'justify-end'
                ]}
                title={column.sortTitle}
                onclick={() => onsort(column.sort)}
              >
                {column.label}
                <SortIcon
                  size={14}
                  weight={active ? 'bold' : 'regular'}
                  class={active ? 'text-black' : 'text-gray-500'}
                  aria-hidden="true"
                />
              </button>
            </th>
          {/each}
        </tr>
      </thead>
      <tbody class="divide-y divide-gray-100">
        {#if count}
          {@render children()}
        {/if}
      </tbody>
    </table>
  </div>
  {#if !count}
    <p class="py-8 text-center text-gray-600" aria-live="polite">{empty}</p>
  {/if}

  {#if count}
    <div
      class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 px-5 py-3 text-gray-600"
    >
      <span aria-live="polite">
        Showing {format(offset + 1)}–{format(offset + count)} of {format(total)}
      </span>
      {#if total > PAGE_SIZE}
        <Pagination
          aria-label={label + ' pagination'}
          count={total}
          perPage={PAGE_SIZE}
          bind:page={() => currentPage, onpagechange}
        />
      {/if}
    </div>
  {/if}
</div>
