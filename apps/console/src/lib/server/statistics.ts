import { error } from '@sveltejs/kit'
import { restFetch } from './rest.js'
import {
  resolveStatisticsPeriod,
  statisticsInterval
} from '$lib/statistics-periods.js'
import type { MapTrend, Statistics, StatisticsHistory } from '$lib/types.js'

// Activity backfills record additions, not daily totals. Keep the two series
// separate so the card can identify what it shows before a second snapshot.
function getMapTrend(days: StatisticsHistory['periods']): MapTrend {
  const mapsAdded = days.reduce((sum, day) => sum + day.mapsAdded, 0)
  // The card covers 30 days even when a new domain has fewer daily records.
  const averageAddedPerDay = days.length ? mapsAdded / 30 : null
  const totals = days.flatMap(({ stockDay, maps }) =>
    stockDay && maps !== null ? [{ day: stockDay, maps }] : []
  )
  if (totals.length >= 2)
    return { kind: 'totals', points: totals, mapsAdded, averageAddedPerDay }

  let added = 0
  const points = days.map(({ period, mapsAdded }) => {
    added += mapsAdded
    return { day: period, maps: added }
  })
  return { kind: 'additions', points, mapsAdded, averageAddedPerDay }
}

export async function loadStatisticsHistory(
  url: URL,
  apiPath: string,
  { firstDay, measuredAt }: Statistics,
  historyPath: string
) {
  let selection
  try {
    selection = resolveStatisticsPeriod(url.searchParams, firstDay)
  } catch {
    error(400, 'Unknown statistics period')
  }
  const grouping = url.searchParams.get('interval') ?? 'auto'
  const interval =
    grouping === 'auto'
      ? statisticsInterval(selection.from, selection.through)
      : grouping
  function fetchHistory(
    path: string,
    from: string,
    through: string,
    interval: string
  ) {
    const query = new URLSearchParams({ from, through, interval })
    return restFetch<StatisticsHistory>(`${path}/history?${query}`)
  }

  // The overview always ends on the latest measured UTC day, even when
  // the user is exploring an older period in the charts below.
  const trend = resolveStatisticsPeriod(
    new URLSearchParams({ period: '30d' }),
    firstDay,
    new Date(measuredAt)
  )
  const includesTrend =
    apiPath === historyPath &&
    interval === 'day' &&
    selection.from <= trend.from &&
    selection.through >= trend.through
  const requested = fetchHistory(
    historyPath,
    selection.from,
    selection.through,
    interval
  )
  const [history, daily] = await Promise.all([
    requested,
    includesTrend
      ? requested
      : fetchHistory(apiPath, trend.from, trend.through, 'day')
  ])

  const days = daily.periods.filter(
    ({ period }) => period >= trend.from && period <= trend.through
  )
  return {
    history: { ...history, period: selection.period, grouping },
    mapTrend: getMapTrend(days)
  }
}
