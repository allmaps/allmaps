<script lang="ts">
  import '../../../css/ui-base.css'
  import {
    Pagination as Root,
    PaginationEllipsis,
    PaginationItem,
    PaginationLink,
    PaginationList,
    PaginationNext,
    PaginationPrevious
  } from '@ui-sdk/svelte/pagination'
  import type { HTMLAttributes } from 'svelte/elements'
  import CaretLeftIcon from 'phosphor-svelte/lib/CaretLeftIcon'
  import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon'

  let {
    page = $bindable(0),
    count,
    perPage = 25,
    hasNext = false,
    onPageChange,
    disabled = false,
    previousLabel = 'Previous',
    nextLabel = 'Next',
    'aria-label': label = 'Pagination',
    class: className
  }: Pick<HTMLAttributes<HTMLElement>, 'aria-label' | 'class'> & {
    page?: number
    count: number | null
    perPage?: number
    hasNext?: boolean
    onPageChange?: (page: number) => void
    disabled?: boolean
    previousLabel?: string
    nextLabel?: string
  } = $props()

  // With cursors only the current page and the next step are known.
  const pageCount = $derived(
    count === null
      ? page + 1 + Number(hasNext)
      : Math.max(1, Math.ceil(count / perPage))
  )
  const control =
    'inline-flex h-10 min-w-10 cursor-pointer items-center justify-center gap-1 rounded-lg px-2 font-medium tabular-nums transition-colors select-none not-aria-disabled:hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-40 data-current:bg-foreground data-current:text-background data-current:hover:bg-foreground'

  // Allmaps uses zero-based indexes for arrays and URLs. UI SDK starts at 1.
  function changePage(pageNumber: number) {
    const index = pageNumber - 1
    page = index
    onPageChange?.(index)
  }
</script>

<Root
  aria-label={label}
  class={['allmaps-ui text-foreground', className]}
  {disabled}
  {pageCount}
  bind:page={() => page + 1, changePage}
>
  <PaginationList
    class="m-0 flex list-none flex-wrap items-center justify-center gap-1 p-0 text-sm"
  >
    {#snippet children({ items, page: current })}
      <PaginationItem>
        <PaginationPrevious class={control} aria-label={previousLabel}>
          <CaretLeftIcon aria-hidden="true" size={18} class="rtl:rotate-180" />
          {#if count === null}{previousLabel}{/if}
        </PaginationPrevious>
      </PaginationItem>
      {#each count === null ? [current] : items as item (item)}
        <PaginationItem>
          {#if typeof item === 'number'}
            <PaginationLink
              page={item}
              aria-label={`Page ${item}`}
              class={control}
            />
          {:else}
            <PaginationEllipsis
              class="inline-flex h-10 w-6 items-center justify-center text-muted-foreground"
            />
          {/if}
        </PaginationItem>
      {/each}
      <PaginationItem>
        <PaginationNext class={control} aria-label={nextLabel}>
          {#if count === null}{nextLabel}{/if}
          <CaretRightIcon aria-hidden="true" size={18} class="rtl:rotate-180" />
        </PaginationNext>
      </PaginationItem>
    {/snippet}
  </PaginationList>
</Root>
