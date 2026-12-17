import { describe, expect, it } from 'vitest'
import {
  resolveStatisticsPeriod,
  statisticsInterval
} from '../src/lib/statistics-periods.js'

describe('statistics homepage periods', () => {
  const recordedFrom = '2022-07-10'
  const now = new Date('2026-01-03T00:00:00Z')

  it('starts on twelve complete UTC months with monthly bars', () => {
    const { from, through } = resolveStatisticsPeriod(
      new URLSearchParams(),
      recordedFrom,
      now
    )
    expect([from, through]).toEqual(['2025-01-01', '2025-12-31'])
    expect(statisticsInterval(from, through)).toBe('month')
  })

  it('uses the first stored day for all time', () => {
    expect(
      resolveStatisticsPeriod(
        new URLSearchParams('period=all'),
        recordedFrom,
        now
      )
    ).toEqual({
      period: 'all',
      from: recordedFrom,
      through: '2026-01-03'
    })
  })
})
