import { beforeEach, expect, it, vi } from 'vitest'
import { USER_MAX_LIMIT } from '@allmaps/api-shared/tiers'
import type { ConsoleUser, Organization } from '../src/lib/types.js'
import { load as loadLayout } from '../src/routes/+layout.server.js'
import {
  columnMaxima,
  directoryPage,
  filterDirectory,
  visibleMemberships,
  searchDirectory,
  sortDirectory,
  tableState,
  tableQuery,
  userDirectory,
  organizationDirectory,
  PAGE_SIZE
} from '../src/lib/table.js'
import { load as loadUsers } from '../src/routes/users/+page.server.js'
import { load as loadOrganizations } from '../src/routes/organizations/+page.server.js'

const { fetchPage } = vi.hoisted(() => ({ fetchPage: vi.fn() }))
vi.mock('$app/server', () => ({
  getRequestEvent: () => ({
    fetch: fetchPage,
    request: new Request('https://console.example')
  })
}))
vi.mock('../src/lib/server/console-env.js', () => ({
  consoleEnv: { PUBLIC_REST_BASE_URL: 'https://api.example' }
}))

beforeEach(() => {
  fetchPage.mockReset()
})

function response(rows: unknown[], next?: string) {
  return Response.json(rows, {
    headers: next
      ? {
          Link: `<https://api.example/organizations?limit=100&cursor=${next}>; rel="next"`
        }
      : {}
  })
}

function event(search = '', role = 'admin') {
  const url = new URL('https://console.example/organizations' + search)
  const locals = {
    getConsoleSession: async () => ({ user: { id: 'my-account', role } })
  }
  return {
    url,
    locals,
    setHeaders: vi.fn(),
    parent: () =>
      loadLayout({
        url,
        locals,
        route: { id: url.pathname }
      } as unknown as Parameters<typeof loadLayout>[0])
  } as unknown as Parameters<typeof loadUsers>[0] &
    Parameters<typeof loadOrganizations>[0]
}

function params(index = 0) {
  return new URL(fetchPage.mock.calls[index][0]).searchParams
}

it('loads the entire admin user directory once, independent of table state', async () => {
  const users = Array.from({ length: 501 }, (_, i) => ({
    id: String(i),
    name: 'User ' + i
  }))
  fetchPage.mockResolvedValueOnce(response(users))
  const request = event('?page=3&sort=email&dir=desc&q=missing')
  await expect(loadUsers(request)).resolves.toEqual({ users })
  expect(fetchPage).toHaveBeenCalledTimes(1)
  expect(fetchPage.mock.calls[0][0]).toBe('https://api.example/users?limit=-1')
  expect(request.setHeaders).toHaveBeenCalledWith({
    'cache-control': 'private, no-store'
  })
})

it('joins the admin directory with a single snapshot by organization ID', async () => {
  const organizations = [
    { id: 'https://api.example/organizations/a' },
    { id: 'b' }
  ]
  fetchPage
    .mockResolvedValueOnce(response(organizations))
    .mockResolvedValueOnce(
      Response.json({
        organizations: [
          { id: null, maps: 200, images: 500, georeferencedImages: 150 },
          { id: 'a', maps: 8, images: 16, georeferencedImages: 6 }
        ]
      })
    )
  await expect(
    loadOrganizations(event('?q=other&sort=members&limit=1'))
  ).resolves.toMatchObject({
    organizations: [
      { statistics: { maps: 8, images: 16, georeferencedPercentage: 37.5 } },
      { statistics: { maps: 0, images: 0, georeferencedPercentage: null } }
    ]
  })
  expect(fetchPage.mock.calls.map(([url]) => url)).toEqual([
    'https://api.example/organizations?limit=-1',
    'https://api.example/statistics/organizations'
  ])
})

it('keeps the directory available without reporting false zeros on snapshot failure', async () => {
  fetchPage
    .mockResolvedValueOnce(response([{ id: 'a' }]))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
  await expect(loadOrganizations(event())).resolves.toMatchObject({
    statisticsUnavailable: true,
    organizations: [{ id: 'a', statistics: undefined }]
  })
})

it('loads all collaborator organizations in one request', async () => {
  fetchPage
    .mockResolvedValueOnce(response([{ id: 'a' }, { id: 'b' }]))
    .mockResolvedValueOnce(
      Response.json({
        organizations: [{ id: 'b', maps: 0, images: 4, georeferencedImages: 0 }]
      })
    )
  await expect(
    loadOrganizations(event('?limit=-1', 'collaborator'))
  ).resolves.toMatchObject({
    organizations: [
      { id: 'a' },
      { id: 'b', statistics: { images: 4, georeferencedPercentage: 0 } }
    ]
  })
  expect(fetchPage.mock.calls.map(([url]) => url)).toEqual([
    'https://api.example/organizations?limit=-1',
    'https://api.example/statistics/organizations'
  ])
})

it('applies membership filters on every page, ignoring URL overrides', async () => {
  fetchPage
    .mockResolvedValueOnce(
      Response.json({
        organizations: ['b', 'a'].map((id) => ({ organization: { id } }))
      })
    )
    .mockResolvedValueOnce(response([{ id: 'a' }], 'more'))
    .mockResolvedValueOnce(response([{ id: 'b' }]))
  await expect(
    loadOrganizations(event('?limit=-1&id=other', 'user'))
  ).resolves.toMatchObject({
    organizations: [{ id: 'a' }, { id: 'b' }]
  })
  expect(fetchPage).toHaveBeenCalledTimes(3)
  for (const index of [1, 2]) {
    expect(params(index).getAll('id')).toEqual(['a', 'b'])
    expect(params(index).get('limit')).toBe(String(USER_MAX_LIMIT))
  }
})

it('batches large membership filters without dropping organizations', async () => {
  const ids = Array.from({ length: USER_MAX_LIMIT + 1 }, (_, i) => String(i))
  fetchPage
    .mockResolvedValueOnce(
      Response.json({
        organizations: ids.map((id) => ({ organization: { id } }))
      })
    )
    .mockResolvedValueOnce(response([{ id: 'a' }]))
    .mockResolvedValueOnce(response([{ id: 'b' }]))
  await expect(loadOrganizations(event('', 'user'))).resolves.toMatchObject({
    organizations: [{ id: 'a' }, { id: 'b' }]
  })
  expect([...params(1).getAll('id'), ...params(2).getAll('id')]).toEqual(
    ids.sort()
  )
})

it('skips the public directory for nonmembers', async () => {
  fetchPage.mockResolvedValueOnce(Response.json({ organizations: [] }))
  await expect(loadOrganizations(event('', 'user'))).rejects.toMatchObject({
    status: 303,
    location: '/'
  })
  expect(fetchPage).toHaveBeenCalledTimes(1)
})

it('keeps API validation details out of the page error', async () => {
  fetchPage.mockResolvedValueOnce(
    Response.json(
      {
        status: 422,
        error: JSON.stringify({ property: '/sort', found: { sort: 'domains' } })
      },
      { status: 422 }
    )
  )
  await expect(loadOrganizations(event('?sort=domains'))).rejects.toMatchObject(
    {
      status: 422,
      body: { message: 'Could not load the requested data.' }
    }
  )
})

it('cleans up old signed URLs before loading directory data', async () => {
  await expect(
    loadUsers(event('?sort=email&offset=40&cursor=old'))
  ).rejects.toMatchObject({
    status: 303,
    location: '/users?sort=email&page=3'
  })
  expect(fetchPage).not.toHaveBeenCalled()
})

it('searches and paginates locally across the whole directory', () => {
  const users: ConsoleUser[] = Array.from({ length: PAGE_SIZE }, (_, i) => ({
    id: String(i),
    name: 'Museum'
  }))
  users.push(
    { id: 'extra', email: 'museum@example.com' },
    { id: 'other', name: 'miss' }
  )
  const result = searchDirectory(users, ' MuSeum ', userDirectory.searchValues)
  expect(result).toHaveLength(PAGE_SIZE + 1)
  expect(directoryPage(result, 0).visible).toHaveLength(PAGE_SIZE)
  expect(directoryPage(result, 99)).toEqual({
    offset: PAGE_SIZE,
    visible: [users[PAGE_SIZE]]
  })
  expect(directoryPage([], 4)).toEqual({ offset: 0, visible: [] })
  expect(fetchPage).not.toHaveBeenCalled()
})

it('scales maps and images independently across filtered pages regardless of sort', () => {
  const rows = Array.from({ length: PAGE_SIZE + 2 }, (_, index) => ({
    id: String(index),
    maps: index,
    images: (PAGE_SIZE + 1 - index) * 10,
    name: index <= PAGE_SIZE ? 'Museum' : 'Library'
  }))
  const columns = [
    { label: 'Name', sort: 'name' },
    { label: 'Maps', sort: 'maps', numeric: true },
    { label: 'Images', sort: 'images', numeric: true }
  ] as const
  const maxima = (matches: typeof rows) =>
    columnMaxima(matches, columns, (row, field) => row[field])
  for (const { sort } of columns) {
    for (const direction of ['asc', 'desc'] as const) {
      const sorted = sortDirectory(rows, (row) => row[sort], direction)
      const matches = searchDirectory(sorted, 'museum', (row) => [row.name])
      expect(maxima(sorted)).toEqual({
        maps: PAGE_SIZE + 1,
        images: (PAGE_SIZE + 1) * 10
      })
      expect(maxima(matches)).toEqual({
        maps: PAGE_SIZE,
        images: (PAGE_SIZE + 1) * 10
      })
    }
  }
  expect(maxima([])).toEqual({ maps: 0, images: 0 })
  expect(columnMaxima(rows, columns, () => null)).toEqual({
    maps: 0,
    images: 0
  })
})

it('sorts users without changing the source and searches organization names', () => {
  const users: ConsoleUser[] = [
    { id: 'c', name: 'Zulu', role: 'admin' },
    {
      id: 'b',
      name: 'alpha',
      organizations: [
        {
          userRole: 'owner',
          organization: { id: '1', name: 'Museum', slug: 'museum' }
        }
      ]
    },
    { id: 'a', name: 'Alpha', slug: 'find-me' }
  ]
  const { order, searchValues } = userDirectory
  expect(sortDirectory(users, order.name, 'asc').map((u) => u.id)).toEqual([
    'a',
    'b',
    'c'
  ])
  expect(sortDirectory(users, order.organizations, 'desc')[0].id).toBe('b')
  expect(sortDirectory(users, order.role, 'asc')[0].id).toBe('c')
  expect(searchDirectory(users, 'museum', searchValues)).toEqual([users[1]])
  expect(searchDirectory(users, 'find-me', searchValues)).toEqual([users[2]])
  expect(users[0].id).toBe('c')
})

it('searches organization domains and sorts by numeric counts and plan tier', () => {
  const base = { createdAt: '2026-01-01', displayCollections: false }
  const organizations: Organization[] = [
    {
      ...base,
      id: 'a',
      name: 'Archive',
      slug: 'archive',
      plan: 'innovator',
      domains: []
    },
    {
      ...base,
      id: 'b',
      name: 'Museum',
      slug: 'museum',
      plan: 'supporter',
      domains: ['archive.example'],
      users: [
        {
          role: 'owner',
          createdAt: base.createdAt,
          user: { id: '1', name: 'A', email: 'a@example.org' }
        }
      ]
    },
    {
      ...base,
      id: 'c',
      name: 'Library',
      slug: 'library',
      plan: null,
      domains: []
    }
  ]
  const { order, searchValues } = organizationDirectory
  expect(searchDirectory(organizations, 'archive', searchValues)).toEqual(
    organizations.slice(0, 2)
  )
  for (const field of ['members', 'domains'] as const) {
    expect(sortDirectory(organizations, order[field], 'desc')[0].id).toBe('b')
  }
  expect(
    sortDirectory(organizations, order.plan, 'asc').map((o) => o.id)
  ).toEqual(['c', 'b', 'a'])
})

it('sorts counts and percentages numerically, keeping missing percentages last', () => {
  const base = {
    createdAt: '2026-01-01',
    displayCollections: false,
    name: 'Museum',
    slug: 'museum',
    domains: [],
    plan: null
  }
  const organizations = [
    {
      ...base,
      id: 'a',
      statistics: { maps: 0, images: 0, georeferencedPercentage: null }
    },
    {
      ...base,
      id: 'b',
      statistics: { maps: 12, images: 9, georeferencedPercentage: 100 }
    },
    {
      ...base,
      id: 'c',
      statistics: { maps: 9, images: 100, georeferencedPercentage: 9 }
    }
  ]
  const { order } = organizationDirectory
  expect(sortDirectory(organizations, order.maps, 'desc')[0].id).toBe('b')
  expect(sortDirectory(organizations, order.images, 'desc')[0].id).toBe('c')
  expect(
    sortDirectory(organizations, order.georeferencedPercentage, 'asc').map(
      (row) => row.id
    )
  ).toEqual(['c', 'b', 'a'])
  expect(
    sortDirectory(organizations, order.georeferencedPercentage, 'desc').map(
      (row) => row.id
    )
  ).toEqual(['b', 'c', 'a'])
})

it('filters by exact plan including organizations without one', () => {
  const { order, filters } = organizationDirectory
  const base = {
    createdAt: '2026-01-01',
    displayCollections: false,
    domains: [],
    name: 'Supporter Museum',
    slug: 'museum'
  }
  const organizations: Organization[] = [
    { ...base, id: 'a', plan: 'supporter' },
    { ...base, id: 'b', plan: null }
  ]
  const { matches, counts } = filterDirectory(organizations, filters, {
    plan: 'supporter'
  })
  expect(matches).toEqual([organizations[0]])
  expect(counts.plan).toEqual({
    all: 2,
    none: 1,
    contributor: 0,
    supporter: 1,
    innovator: 0
  })
  const searched = searchDirectory(
    organizations,
    'missing',
    organizationDirectory.searchValues
  )
  expect(filterDirectory(searched, filters, {}).counts.plan).toEqual({
    all: 0,
    none: 0,
    contributor: 0,
    supporter: 0,
    innovator: 0
  })
  expect(
    filterDirectory(organizations, filters, { plan: 'none' }).matches
  ).toEqual([organizations[1]])
  for (const plan of ['contributor', 'supporter', 'innovator', 'none']) {
    const query = 'sort=images&dir=desc&q=museum&plan=' + plan + '&page=2'
    const state = tableState(query, order, filters)
    expect(state.filters.plan).toBe(plan)
    expect(tableQuery(state)).toBe(query)
    expect(tableQuery({ ...state, filters: { plan: 'all' }, index: 0 })).toBe(
      'sort=images&dir=desc&q=museum'
    )
  }
  expect(tableState('plan=unknown', order, filters).filters).toEqual({})
})

it('combines roles and memberships and counts each user once per option', () => {
  const membership = (id: string, plan?: 'supporter' | 'innovator' | null) => ({
    userRole: 'member',
    organization: { id, name: id, slug: id, plan }
  })
  const users: ConsoleUser[] = [
    {
      id: 'a',
      name: 'Alpha',
      role: 'admin',
      organizations: [
        membership('A', 'supporter'),
        membership('B', 'innovator'),
        membership('C', 'innovator')
      ]
    },
    {
      id: 'b',
      name: 'Beta',
      role: 'admin',
      organizations: [membership('D', null)]
    },
    {
      id: 'c',
      name: 'Gamma',
      role: 'collaborator',
      organizations: [membership('E', 'innovator')]
    },
    { id: 'd', name: 'Delta', role: null, organizations: [] },
    { id: 'e', name: 'Echo', organizations: [membership('F')] }
  ]
  const { order, filters, searchValues } = userDirectory
  const query =
    'sort=organizations&dir=desc&organization=innovator&role=admin&page=2'
  const state = tableState(query, order, filters)
  expect(tableQuery(state)).toBe(query)
  const { matches, counts } = filterDirectory(users, filters, state.filters)
  expect(matches).toEqual([users[0]])
  expect(counts.organization).toEqual({
    all: 2,
    with: 2,
    without: 0,
    'no-plan': 1,
    contributor: 0,
    supporter: 1,
    innovator: 1
  })
  expect(counts.role).toEqual({ all: 2, admin: 1, collaborator: 1, user: 0 })
  expect(visibleMemberships(users[0], 'innovator')[0].organization.id).toBe('B')
  expect(users[0].organizations?.[0].organization.id).toBe('A')
  expect(
    filterDirectory(users, filters, { organization: 'without' }).matches
  ).toEqual([users[3]])
  expect(
    filterDirectory(users, filters, { organization: 'no-plan' }).matches
  ).toEqual([users[1]])
  expect(
    filterDirectory(users, filters, { role: 'user', organization: 'with' })
      .matches
  ).toEqual([users[4]])
  const searched = searchDirectory(users, 'alpha', searchValues)
  expect(filterDirectory(searched, filters, {}).counts.role.all).toBe(1)
  expect(
    tableState('plan=innovator&role=bad&organization=unknown', order, filters)
      .filters
  ).toEqual({})
})

it('round trips shareable URLs and ignores invalid table options', () => {
  const query = 'sort=email&dir=desc&q=A%26B&page=3'
  const state = tableState(query, userDirectory.order)
  expect(state).toEqual({
    filters: {},
    sortBy: 'email',
    sortDir: 'desc',
    searchValue: 'A&B',
    index: 2
  })
  expect(tableQuery(state)).toBe(query)
  for (const field of ['plan', 'toString', '__proto__']) {
    expect(
      tableQuery(
        tableState('sort=' + field + '&dir=no&page=-2', userDirectory.order)
      )
    ).toBe('')
  }
})
