import { describe, expect, it } from 'vitest'
import {
  chartSeries,
  dateTicks,
  periodLabel
} from '../src/lib/statistics-chart.js'

describe('statistics charts', () => {
  it('shows maps, images and manifests in order with independent running totals', () => {
    const series = chartSeries([
      { mapsAdded: 5, imagesAdded: 10, manifestsAdded: 1 },
      { mapsAdded: 0, imagesAdded: 20, manifestsAdded: 2 },
      { mapsAdded: 3, imagesAdded: 30, manifestsAdded: 4 }
    ])
    expect(series.map(({ title, total }) => [title, total])).toEqual([
      ['Maps added', 8],
      ['Images added', 60],
      ['Manifests added', 7]
    ])
    expect(series.map(({ points }) => points[1])).toEqual([
      { value: 0, cumulative: 5 },
      { value: 20, cumulative: 30 },
      { value: 2, cumulative: 3 }
    ])
  })

  it('keeps all three charts when the selection has no activity', () => {
    expect(chartSeries([]).map(({ points }) => points)).toEqual([[], [], []])
  })

  const months = Array.from(
    { length: 12 },
    (_, index) => new Date(Date.UTC(2025, 11 + index, 1))
  )
  it('labels every month when space permits and marks the change of year', () => {
    const ticks = dateTicks(
      months,
      months.map((_, index) => 48 + index * 65),
      'month',
      850
    )
    expect(ticks.map((tick) => tick.label)).toEqual([
      'Dec ’25',
      'Jan ’26',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov'
    ])
  })

  it('uses full months and years when they fit, including at the SVG edges', () => {
    const dates = months.slice(0, 3)
    const wide = dateTicks(dates, [48, 220, 402], 'month', 440)
    expect(wide.map(({ label }) => label)).toEqual([
      'December 2025',
      'January 2026',
      'February 2026'
    ])
    expect(wide[0].x).toBeGreaterThanOrEqual(60)
    expect(wide[2].x).toBeLessThanOrEqual(380)
    const medium = dateTicks(dates, [48, 117, 186], 'month', 240)
    expect(medium.map(({ label }) => label)).toEqual([
      'Dec 2025',
      'Jan 2026',
      'Feb 2026'
    ])
  })

  it.each(['day', 'week'] as const)(
    'adapts %s labels to UTC dates and available space',
    (interval) => {
      const dates = [
        new Date('2024-09-01T00:00:00Z'),
        new Date('2024-09-08T00:00:00Z')
      ]
      expect(dateTicks(dates, [48, 302], interval, 340)[0].label).toBe(
        'September 1, 2024'
      )
      expect(dateTicks(dates, [48, 172], interval, 210)[0].label).toBe(
        'Sep 1, 2024'
      )
      expect(dateTicks(dates, [48, 132], interval, 170)[0].label).toBe(
        'Sep 1 ’24'
      )
    }
  )

  it('keeps the first and last labels on narrow and uneven scales', () => {
    const ticks = dateTicks(
      months,
      [0, 10, 20, 85, 95, 105, 115, 145, 155, 165, 175, 190],
      'month',
      228
    )
    expect(ticks.map((tick) => tick.index)).toEqual([0, 3, 11])
    expect(dateTicks([], [], 'day', 240)).toEqual([])
    expect(dateTicks([months[0]], [120], 'year', 240)).toEqual([
      { index: 0, x: 120, label: '2025' }
    ])
  })

  it('labels full calendar months and clips partial groups to the chosen UTC dates', () => {
    const range = { from: '2024-02-01', through: '2024-03-02' }
    expect(periodLabel('2024-02-01', { ...range, interval: 'month' })).toBe(
      'February 2024'
    )
    expect(periodLabel('2024-03-01', { ...range, interval: 'month' })).toMatch(
      /^Mar 1.*2, 2024$/
    )
    expect(periodLabel('2024-01-29', { ...range, interval: 'week' })).toMatch(
      /^Feb 1.*4, 2024$/
    )
  })
})
