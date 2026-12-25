<script lang="ts">
  import '../../../css/ui-base.css'
  import {
    CalendarDay,
    CalendarGrid,
    CalendarHeading,
    CalendarMonthSelect,
    CalendarNext,
    CalendarPrevious,
    CalendarWeekday,
    CalendarWeekdays,
    CalendarWeeks,
    CalendarYearSelect,
    DatePicker as Root,
    DatePickerContent,
    DatePickerHint,
    DatePickerInput,
    DatePickerTrigger
  } from '@ui-sdk/svelte/date-picker'
  import CalendarBlankIcon from 'phosphor-svelte/lib/CalendarBlankIcon'
  import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon'
  import CaretLeftIcon from 'phosphor-svelte/lib/CaretLeftIcon'
  import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon'
  import type { ComponentProps } from 'svelte'
  import { cn } from '../utils.js'

  type Props = Pick<
    ComponentProps<typeof Root>,
    | 'name'
    | 'required'
    | 'disabled'
    | 'readOnly'
    | 'min'
    | 'max'
    | 'locale'
    | 'weekStartsOn'
    | 'timeZone'
    | 'class'
  > & {
    id?: string
    'aria-label'?: string
    value?: string
    onValueChange?: (date: string) => void
  }

  let {
    id,
    'aria-label': label,
    value = $bindable(''),
    onValueChange,
    class: className,
    ...rest
  }: Props = $props()

  const calendarSelect =
    'h-9 cursor-pointer appearance-none rounded-ui border-0 bg-transparent ps-2 pe-8 forced-colors:appearance-auto forced-colors:pe-2 font-semibold text-inherit hover:bg-menu-highlight focus-visible:outline-2 focus-visible:outline-foreground'
  const navigation =
    'grid size-9 shrink cursor-pointer place-items-center rounded-ui hover:bg-menu-highlight focus-visible:outline-2 focus-visible:outline-foreground data-disabled:cursor-not-allowed data-disabled:opacity-40'
</script>

<Root
  {...rest}
  mode="single"
  value={value || null}
  onValueChange={(next) => {
    if (Array.isArray(next)) return
    value = next ?? ''
    onValueChange?.(value)
  }}
  class={cn(
    'allmaps-ui flex h-(--allmaps-ui-control-height) w-full min-w-0 flex-nowrap items-center rounded-ui border border-input bg-background text-foreground transition-colors',
    'not-data-disabled:hover:border-muted-foreground focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20 data-open:border-ring data-invalid:border-destructive data-disabled:opacity-50',
    className
  )}
>
  <DatePickerInput
    {id}
    aria-label={label}
    class="h-full min-w-0 flex-1 border-0 bg-transparent ps-2 pe-0 tabular-nums outline-none disabled:cursor-not-allowed"
  />
  <DatePickerTrigger
    class="ms-0 grid h-full w-9 shrink-0 cursor-pointer place-items-center rounded-ui bg-transparent text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground disabled:cursor-not-allowed"
  >
    <CalendarBlankIcon size={18} aria-hidden="true" />
  </DatePickerTrigger>
  <DatePickerHint class="sr-only" />
  <DatePickerContent
    sideOffset={4}
    align="start"
    class="allmaps-ui z-50 max-h-(--available-height) max-w-[calc(100vw-1rem)] grid-cols-1 gap-0 overflow-auto rounded-ui border border-border bg-popover p-2 text-popover-foreground shadow-(--allmaps-ui-shadow)"
  >
    <div class="mb-1 flex items-center justify-between gap-1">
      <CalendarPrevious class={navigation}>
        <CaretLeftIcon size={16} class="rtl:rotate-180" aria-hidden="true" />
      </CalendarPrevious>
      <CalendarHeading class="sr-only" />
      {#each [CalendarMonthSelect, CalendarYearSelect] as Select (Select)}
        <div class="relative flex items-center">
          <Select class={calendarSelect} />
          <CaretDownIcon
            size={14}
            class="pointer-events-none absolute end-2 text-muted-foreground forced-colors:hidden"
            aria-hidden="true"
          />
        </div>
      {/each}
      <CalendarNext class={navigation}>
        <CaretRightIcon size={16} class="rtl:rotate-180" aria-hidden="true" />
      </CalendarNext>
    </div>
    <CalendarGrid>
      <CalendarWeekdays>
        {#snippet children(index)}
          <CalendarWeekday
            {index}
            class="h-8 text-center text-xs font-medium text-muted-foreground"
          />
        {/snippet}
      </CalendarWeekdays>
      <CalendarWeeks>
        {#snippet children(cell)}
          <CalendarDay
            value={cell.date}
            class="size-9 cursor-pointer rounded-ui text-center tabular-nums not-data-selected:hover:bg-menu-highlight focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground data-outside:not-data-selected:text-muted-foreground data-today:font-bold data-today:underline data-selected:bg-pink data-selected:font-semibold data-selected:text-white data-disabled:cursor-not-allowed data-disabled:opacity-40"
          />
        {/snippet}
      </CalendarWeeks>
    </CalendarGrid>
  </DatePickerContent>
</Root>
