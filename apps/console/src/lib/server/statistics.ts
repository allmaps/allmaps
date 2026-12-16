import { restFetch } from './rest.js'
import type { MapTrend, Statistics } from '$lib/types.js'

type DailyStatistics = {
  period: string
  stockDay: string | null
  maps: number | null
  mapsAdded: number
}

// Activity backfills record additions, not daily totals. Keep the two series
// separate so the card can identify what it shows before a second snapshot.
function getMapTrend(days: DailyStatistics[]): MapTrend {
  const mapsAdded = days.reduce((sum, day) => sum + day.mapsAdded, 0)
  const averageAddedPerDay = days.length ? mapsAdded / days.length : null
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

export async function loadMapTrend(path: string, { measuredAt }: Statistics) {
  const end = new Date(measuredAt)
  const start = new Date(end)
  start.setUTCDate(start.getUTCDate() - 29)
  const from = start.toISOString().slice(0, 10)
  const through = end.toISOString().slice(0, 10)
  const query = new URLSearchParams({ from, through, interval: 'day' })
  const { periods } = await restFetch<{ periods: DailyStatistics[] }>(
    `${path}/history?${query}`
  )
  return getMapTrend(
    periods.filter(({ period }) => period >= from && period <= through)
  )
}
