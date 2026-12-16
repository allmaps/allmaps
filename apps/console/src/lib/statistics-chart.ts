import { statisticsColors } from './colors.js'
import type { StatisticsHistory } from './types.js'

type Interval = StatisticsHistory['interval']

export type ChartSelection = { chart: number; index: number }
export type ChartSeries = ReturnType<typeof chartSeries>[number]

const resources = [
  { field: 'mapsAdded', title: 'Maps added', color: statisticsColors.maps },
  {
    field: 'imagesAdded',
    title: 'Images added',
    color: statisticsColors.images
  },
  {
    field: 'manifestsAdded',
    title: 'Manifests added',
    color: statisticsColors.manifests
  }
] as const

type Additions = Pick<
  StatisticsHistory['periods'][number],
  (typeof resources)[number]['field']
>

export function chartSeries(periods: Additions[]) {
  return resources.map(({ field, title, color }) => {
    let total = 0
    const points = periods.map((period) => {
      const value = period[field]
      total += value
      return { value, cumulative: total }
    })
    return { title, color, points, total }
  })
}

const month = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' })
const day = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC'
})
const fullDate = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC'
})
const fullMonth = new Intl.DateTimeFormat('en', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC'
})

const shortMonthYear = new Intl.DateTimeFormat('en', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC'
})
const longDate = new Intl.DateTimeFormat('en', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC'
})

export function periodLabel(
  period: string,
  {
    interval,
    from,
    through
  }: Pick<StatisticsHistory, 'interval' | 'from' | 'through'>
) {
  const start = new Date(period)
  if (interval === 'day') return fullDate.format(start)
  const end = new Date(start)
  if (interval === 'week') end.setUTCDate(end.getUTCDate() + 6)
  if (interval === 'month') end.setUTCMonth(end.getUTCMonth() + 1, 0)
  if (interval === 'year') end.setUTCMonth(11, 31)

  // Calendar groups at either end can be only partly in the selection.
  const first = Math.max(+start, Date.parse(from))
  const last = Math.min(+end, Date.parse(through))
  if (first === +start && last === +end) {
    if (interval === 'month') return fullMonth.format(start)
    if (interval === 'year') return String(start.getUTCFullYear())
  }
  return fullDate.formatRange(first, last)
}

export function dateTicks(
  dates: Date[],
  positions: number[],
  interval: Interval,
  width: number
) {
  const last = dates.length - 1
  if (last < 0) return []
  const spacing = interval === 'year' ? 46 : interval === 'month' ? 62 : 80
  // Check pixel gaps, including when a series skips calendar periods.
  const ticks: { index: number; x: number; label: string }[] = []
  let previousYear
  for (let index = 0; index <= last; index++) {
    const previous = ticks.at(-1)
    if (previous && positions[index] - previous.x < spacing) continue
    if (index && index < last && positions[last] - positions[index] < spacing)
      continue
    const date = dates[index]
    const year = date.getUTCFullYear()
    const label = interval === 'month' ? month.format(date) : day.format(date)
    ticks.push({
      index,
      x: positions[index],
      label:
        interval === 'year'
          ? String(year)
          : year === previousYear
            ? label
            : label + ' ’' + String(year).slice(-2)
    })
    previousYear = year
  }
  if (interval === 'year') return ticks

  // Keep the tick density and use the longest format that fits the whole axis.
  // Reserve space at both SVG edges for the first and last labels.
  const formats =
    interval === 'month'
      ? ([
          [120, fullMonth],
          [68, shortMonthYear]
        ] as const)
      : ([
          [144, longDate],
          [98, fullDate]
        ] as const)
  for (const [space, format] of formats) {
    if (width < space) continue
    const centers = ticks.map(({ x }) =>
      Math.max(space / 2, Math.min(x, width - space / 2))
    )
    if (centers.every((x, i) => !i || x - centers[i - 1] >= space)) {
      return ticks.map(({ index }, i) => ({
        index,
        x: centers[i],
        label: format.format(dates[index])
      }))
    }
  }
  return ticks
}
