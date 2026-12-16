import { beforeEach, describe, expect, it, vi } from 'vitest'
import { load as loadLayout } from '../src/routes/+layout.server.js'
import { load } from '../src/routes/+page.server.js'
import { restFetch } from '../src/lib/server/rest.js'

vi.mock('../src/lib/server/rest.js', () => ({ restFetch: vi.fn() }))

vi.mock('../src/lib/server/console-env.js', () => ({ consoleEnv: {} }))
const userId = '1234567890abcdef'
const organizations = [
  { id: 'one', name: 'First' },
  { id: 'two', name: 'Second' }
]
const fetch = vi.mocked(restFetch)
beforeEach(() => {
  fetch.mockReset()
  fetch.mockImplementation(async (path) => {
    if (path === `/users/${userId}`)
      return {
        id: userId,
        organizations: organizations.map((organization) => ({
          organization: {
            ...organization,
            id: 'https://api.example/organizations/' + organization.id
          }
        }))
      }
    if (path === '/statistics/scopes') return organizations
    if (path.endsWith('/statistics'))
      return { firstDay: '2022-07-10', measuredAt: '2026-01-03T02:30:00Z' }
    if (path.includes('/history?'))
      return {
        periods: [
          {
            period: '2025-12-04',
            stockDay: '2025-12-04',
            maps: 80,
            mapsAdded: 12
          },
          {
            period: '2025-12-05',
            stockDay: '2025-12-05',
            maps: 90,
            mapsAdded: 0
          },
          { period: '2025-12-06', stockDay: null, maps: null, mapsAdded: 500 },
          {
            period: '2026-01-03',
            stockDay: '2026-01-03',
            maps: 97,
            mapsAdded: 4
          },
          {
            period: '2026-01-04',
            stockDay: '2026-01-04',
            maps: 99,
            mapsAdded: 16
          }
        ]
      }
    if (path === '/statistics/organizations') return { organizations }
    throw new Error('Unexpected statistics endpoint')
  })
})

function event(role: string | null, path = '/') {
  const url = new URL(path, 'https://console.example')
  const locals = {
    getConsoleSession: async () =>
      role ? { user: { id: userId, role } } : null
  }
  return {
    url,
    locals,
    parent: () =>
      loadLayout({
        url,
        locals,
        route: { id: url.pathname }
      } as unknown as Parameters<typeof loadLayout>[0]),
    setHeaders: vi.fn()
  } as unknown as Parameters<typeof load>[0]
}

function homepage(role: string | null, search = '') {
  return load(event(role, '/' + search))
}

describe('homepage statistics', () => {
  it.each(['admin', 'collaborator'])(
    'shows %s the global treemap and lets them open an organization',
    async (role) => {
      await expect(homepage(role)).resolves.toMatchObject({
        dashboard: {
          organization: null,
          snapshot: { distribution: { organizations } }
        }
      })
      fetch.mockClear()
      await expect(homepage(role, '?organization=two')).resolves.toMatchObject({
        dashboard: {
          organization: organizations[1],
          snapshot: { distribution: null }
        }
      })
      expect(fetch).toHaveBeenCalledWith('/organizations/two/statistics')
      expect(fetch).not.toHaveBeenCalledWith('/statistics/organizations')
    }
  )

  it.each(['admin', 'collaborator'])(
    'keeps the overview global when a %s selects an organization in the treemap',
    async (role) => {
      const range = 'from=2025-12-01&through=2026-01-04&interval=day'
      const dashboard = await homepage(
        role,
        '?historyOrganization=two&' + range
      )
      expect(dashboard).toMatchObject({
        dashboard: {
          organization: null,
          historyOrganization: organizations[1],
          snapshot: {
            distribution: { organizations },
            history: { grouping: 'day' }
          }
        }
      })
      expect(fetch).toHaveBeenCalledWith('/statistics')
      expect(fetch).toHaveBeenCalledWith(
        '/organizations/two/statistics/history?' + range
      )
      expect(fetch).toHaveBeenCalledWith(
        '/statistics/history?from=2025-12-05&through=2026-01-03&interval=day'
      )
      expect(fetch).not.toHaveBeenCalledWith('/organizations/two/statistics')
      expect(
        fetch.mock.calls.filter(([path]) => path.includes('/history?'))
      ).toHaveLength(2)
    }
  )

  it('validates treemap selections and keeps the page scope authoritative', async () => {
    await expect(
      homepage('admin', '?historyOrganization=unknown')
    ).rejects.toMatchObject({ status: 404 })
    await expect(
      homepage('user', '?historyOrganization=unknown')
    ).resolves.toMatchObject({
      dashboard: { historyOrganization: organizations[0] }
    })
    await expect(
      homepage('admin', '?organization=two&historyOrganization=one')
    ).resolves.toMatchObject({
      dashboard: { historyOrganization: organizations[1] }
    })
    expect(fetch.mock.calls.some(([path]) => path.includes('/unknown/'))).toBe(
      false
    )
  })

  it('uses the same server data for both chart display modes', async () => {
    const totals = await homepage('admin', '?period=30d&view=cumulative')
    expect(totals).toEqual(await homepage('admin', '?period=30d'))
  })

  it('loads the last 30 UTC days for the selected organization independently of chart filters', async () => {
    await expect(
      homepage(
        'user',
        '?organization=two&from=2023-01-01&through=2023-12-31&interval=month&view=cumulative'
      )
    ).resolves.toMatchObject({
      dashboard: {
        snapshot: {
          history: { grouping: 'month' },
          mapTrend: {
            kind: 'totals',
            mapsAdded: 504,
            averageAddedPerDay: 16.8,
            points: [
              { day: '2025-12-05', maps: 90 },
              { day: '2026-01-03', maps: 97 }
            ]
          }
        }
      }
    })
    expect(fetch).toHaveBeenCalledWith(
      '/organizations/two/statistics/history?from=2025-12-05&through=2026-01-03&interval=day'
    )
    expect(fetch).toHaveBeenCalledWith(
      '/organizations/two/statistics/history?from=2023-01-01&through=2023-12-31&interval=month'
    )
  })

  it('reuses overlapping daily history and excludes unmeasured days from the Maps card', async () => {
    await expect(
      homepage('admin', '?from=2025-12-01&through=2026-01-04&interval=day')
    ).resolves.toMatchObject({
      dashboard: {
        snapshot: {
          mapTrend: {
            kind: 'totals',
            mapsAdded: 504,
            averageAddedPerDay: 16.8,
            points: [
              { day: '2025-12-05', maps: 90 },
              { day: '2026-01-03', maps: 97 }
            ]
          }
        }
      }
    })
    expect(
      fetch.mock.calls.filter(([path]) => path.includes('/history?'))
    ).toHaveLength(1)
  })

  it('labels cumulative additions separately until there are two measured totals', async () => {
    fetch
      .mockResolvedValueOnce(organizations)
      .mockResolvedValueOnce({
        firstDay: '2022-07-10',
        measuredAt: '2026-01-03T02:30:00Z'
      })
      .mockResolvedValueOnce({
        periods: [
          { period: '2026-01-01', mapsAdded: 5, stockDay: null, maps: null },
          { period: '2026-01-02', mapsAdded: 0, stockDay: null, maps: null },
          {
            period: '2026-01-03',
            mapsAdded: 4,
            stockDay: '2026-01-03',
            maps: 125
          }
        ]
      })
    await expect(
      homepage('admin', '?from=2025-12-05&through=2026-01-03&interval=day')
    ).resolves.toMatchObject({
      dashboard: {
        snapshot: {
          mapTrend: {
            kind: 'additions',
            mapsAdded: 9,
            averageAddedPerDay: 0.3,
            points: [
              { day: '2026-01-01', maps: 5 },
              { day: '2026-01-02', maps: 5 },
              { day: '2026-01-03', maps: 9 }
            ]
          }
        }
      }
    })
  })

  it.each([
    { recordedDays: 0, average: null },
    { recordedDays: 2, average: 1 },
    { recordedDays: 30, average: 1 }
  ])(
    'averages over 30 days with $recordedDays recorded days',
    async ({ recordedDays, average }) => {
      const periods = Array.from({ length: recordedDays }, (_, index) => ({
        period: '2025-12-' + String(index + 1).padStart(2, '0'),
        mapsAdded: index === 0 ? 30 : 0
      }))
      fetch
        .mockResolvedValueOnce(organizations)
        .mockResolvedValueOnce({
          firstDay: '2022-07-10',
          measuredAt: '2025-12-30T02:30:00Z'
        })
        .mockResolvedValueOnce({ periods })
      await expect(
        homepage('admin', '?from=2025-12-01&through=2025-12-30&interval=day')
      ).resolves.toMatchObject({
        dashboard: { snapshot: { mapTrend: { averageAddedPerDay: average } } }
      })
    }
  )

  it('provides the organization name for a member with a single membership', async () => {
    fetch.mockResolvedValueOnce({
      id: userId,
      organizations: [{ organization: organizations[1] }]
    })
    await expect(homepage('user')).resolves.toMatchObject({
      dashboard: {
        organizations: [organizations[1]],
        organization: organizations[1]
      }
    })
    expect(fetch).toHaveBeenCalledWith('/organizations/two/statistics')
    expect(fetch).not.toHaveBeenCalledWith('/statistics/scopes')
  })

  it('defaults to a membership and rejects an inaccessible organization', async () => {
    await expect(homepage('user')).resolves.toMatchObject({
      dashboard: {
        organization: organizations[0],
        snapshot: { distribution: null }
      }
    })
    expect(fetch).not.toHaveBeenCalledWith('/statistics')
    await expect(homepage('user', '?organization=two')).resolves.toMatchObject({
      dashboard: {
        organization: organizations[1],
        snapshot: { distribution: null }
      }
    })
    await expect(
      homepage('user', '?organization=elsewhere')
    ).rejects.toMatchObject({ status: 403 })
  })

  it('skips statistics for signed-out users and users without memberships', async () => {
    await expect(homepage(null)).resolves.toMatchObject({ dashboard: null })
    expect(fetch).not.toHaveBeenCalled()
    const profile = { id: userId, name: 'Lee', organizations: [] }
    fetch.mockResolvedValueOnce(profile)
    const page = event('user', '/?organization=elsewhere')
    const layout = await page.parent()
    expect(layout).toMatchObject({ profile, canViewOrganizations: false })
    await expect(
      load({ ...page, parent: async () => layout })
    ).resolves.toEqual({
      dashboard: null
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(`/users/${userId}`)
  })
})
