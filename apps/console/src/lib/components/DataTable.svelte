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
    stacked = false,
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
    minWidth?: string
    stacked?: boolean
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

  <div class="overflow-x-auto">
    <table
      class={[
        'w-full table-fixed text-left',
        minWidth,
        stacked && 'max-md:block'
      ]}
      aria-label={label}
    >
      <thead class={['bg-gray-50 text-gray-700', stacked && 'max-md:block']}>
        <tr
          class={[
            'border-y border-gray-100',
            stacked && 'max-md:flex max-md:flex-wrap'
          ]}
        >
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
                stacked
                  ? 'px-1 md:px-3 lg:px-5'
                  : column.numeric
                    ? 'px-2'
                    : 'px-3 @lg:px-4'
              ]}
            >
              <button
                type="button"
                class={[
                  'flex min-h-11 w-full cursor-pointer items-center gap-1 hover:text-gray-900',
                  stacked && 'max-md:justify-center max-md:text-xs',
                  column.numeric && (stacked ? 'md:justify-end' : 'justify-end')
                ]}
                title={column.sortTitle}
                onclick={() => onsort(column.sort)}
              >
                {#if column.shortLabel}
                  <span class="max-sm:sr-only">{column.label}</span>
                  <span aria-hidden="true" class="sm:hidden"
                    >{column.shortLabel}</span
                  >
                {:else}
                  {column.label}
                {/if}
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
      <tbody class={['divide-y divide-gray-100', stacked && 'max-md:block']}>
        {#if count}
          {@render children()}
        {:else}
          <tr class={stacked ? 'max-md:block' : undefined}>
            <td
              colspan={columns.length}
              class={[
                'py-8 text-center text-gray-600',
                stacked && 'max-md:block'
              ]}
              aria-live="polite">{empty}</td
            >
          </tr>
        {/if}
      </tbody>
    </table>
  </div>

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
