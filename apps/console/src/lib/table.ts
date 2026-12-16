import {
  DIRECTORY_ORDER,
  type UserOrdering,
  type OrganizationOrdering,
  type SortDirection
} from '@allmaps/api-shared/ordering'

import {
  ORGANIZATION_PLANS,
  organizationPlanDetails,
  organizationPlanOrder
} from './organization-plans.js'
import type { ConsoleUser, Organization } from './types.js'

export const PAGE_SIZE = 20

export type TableColumn<Sort extends string = string> = {
  label: string
  shortLabel?: string
  sort: Sort
  sortTitle?: string
  width?: string
  numeric?: boolean
}

type SortValue = string | number | null

type DirectoryFilter = {
  key: string
  label: string
  items: { value: string; label: string }[]
}

type RowFilter<Row> = DirectoryFilter & {
  matches: (row: Row, value: string) => boolean
}

export type Directory<Row, Sort extends string> = {
  filters: RowFilter<Row>[]
  searchValues: (row: Row) => unknown[]
  order: Record<Sort, (row: Row) => SortValue>
}

const planItems = ORGANIZATION_PLANS.map((plan) => ({
  value: plan,
  label: organizationPlanDetails[plan].label
}))

export const userRoleDetails = {
  admin: { label: 'Admin', class: 'bg-pink-100 text-pink-700' },
  collaborator: { label: 'Collaborator', class: 'bg-blue-100 text-blue-700' },
  user: { label: 'User', class: 'bg-gray-100 text-gray-600' }
}

export function accountRole(user: ConsoleUser) {
  return user.role === 'admin' || user.role === 'collaborator'
    ? user.role
    : 'user'
}

type Membership = NonNullable<ConsoleUser['organizations']>[number]

function matchesPlan(membership: Membership, value: string) {
  const plan = membership.organization.plan
  return value === 'no-plan' ? plan === null : plan === value
}

export function visibleMemberships(user: ConsoleUser, filter?: string) {
  const memberships = user.organizations ?? []
  if (!filter || filter === 'with' || filter === 'without') return memberships
  return memberships.toSorted(
    (a, b) => Number(matchesPlan(b, filter)) - Number(matchesPlan(a, filter))
  )
}

export const userDirectory: Directory<
  ConsoleUser,
  NonNullable<UserOrdering['sort']>
> = {
  filters: [
    {
      key: 'organization',
      label: 'Filter by organization',
      items: [
        { value: 'all', label: 'All users' },
        { value: 'with', label: 'With an organization' },
        { value: 'without', label: 'Without an organization' },
        { value: 'no-plan', label: 'Organization without a plan' },
        ...planItems
      ],
      matches: (user, value) => {
        const memberships = user.organizations ?? []
        if (value === 'with') return memberships.length > 0
        if (value === 'without') return memberships.length === 0
        return memberships.some((membership) => matchesPlan(membership, value))
      }
    },
    {
      key: 'role',
      label: 'Filter by role',
      items: [
        { value: 'all', label: 'All roles' },
        ...Object.entries(userRoleDetails).map(([value, { label }]) => ({
          value,
          label
        }))
      ],
      matches: (user, role) => accountRole(user) === role
    }
  ],
  searchValues: (user) => [
    user.name,
    user.email,
    accountRole(user),
    user.slug,
    ...(user.organizations ?? []).map(({ organization }) => organization.name)
  ],
  order: {
    name: (user) => user.name ?? '',
    email: (user) => user.email ?? '',
    role: accountRole,
    organizations: (user) => user.organizations?.length ?? 0,
    createdAt: (user) =>
      user.createdAt ? new Date(user.createdAt).getTime() : 0
  }
}

type OrganizationRow = Organization & {
  statistics?: {
    maps: number
    images: number
    georeferencedPercentage: number | null
  }
}

export const organizationDirectory: Directory<
  OrganizationRow,
  | NonNullable<OrganizationOrdering['sort']>
  | 'maps'
  | 'images'
  | 'georeferencedPercentage'
> = {
  filters: [
    {
      key: 'plan',
      label: 'Filter by plan',
      items: [
        { value: 'all', label: 'All plans' },
        { value: 'none', label: 'No plan' },
        ...planItems
      ],
      matches: (organization, value) => (organization.plan ?? 'none') === value
    }
  ],
  searchValues: (organization) => [
    organization.name,
    organization.slug,
    organization.plan,
    organization.homepage,
    ...(organization.domains ?? [])
  ],
  order: {
    name: (organization) => organization.name,
    slug: (organization) => organization.slug,
    plan: (organization) =>
      organization.plan ? organizationPlanOrder[organization.plan] : 0,
    domains: (organization) => organization.domains?.length ?? 0,
    members: (organization) => organization.users?.length ?? 0,
    maps: (organization) => organization.statistics?.maps ?? null,
    images: (organization) => organization.statistics?.images ?? null,
    georeferencedPercentage: (organization) =>
      organization.statistics?.georeferencedPercentage ?? null,
    createdAt: (organization) => new Date(organization.createdAt).getTime()
  }
}

export type TableState<Sort extends string = string> = {
  filters: Record<string, string>
  searchValue: string
  sortBy: Sort
  sortDir: SortDirection
  index: number
}

type TableOrder = { sort: string; dir: SortDirection }

export function tableState<Sort extends string>(
  query: string | URLSearchParams,
  order: Record<Sort, unknown> | readonly Sort[],
  filters: DirectoryFilter[] = [],
  defaults: TableOrder = DIRECTORY_ORDER
): TableState<Sort> {
  const params = typeof query === 'string' ? new URLSearchParams(query) : query
  const sort = params.get('sort')
  const valid =
    sort &&
    (Array.isArray(order) ? order.includes(sort) : Object.hasOwn(order, sort))
  const sortBy = (valid ? sort : defaults.sort) as Sort
  const dir = params.get('dir')
  const page = Number(params.get('page'))
  const selected: Record<string, string> = {}
  for (const { key, items } of filters) {
    const value = params.get(key)
    if (value && value !== 'all' && items.some((item) => item.value === value))
      selected[key] = value
  }
  return {
    filters: selected,
    searchValue: params.get('q') ?? '',
    sortBy,
    sortDir:
      dir === 'asc' || dir === 'desc'
        ? dir
        : sortBy === defaults.sort
          ? defaults.dir
          : 'asc',
    index: Number.isSafeInteger(page) && page > 0 ? page - 1 : 0
  }
}

export function tableQuery(
  state: TableState,
  defaults: TableOrder = DIRECTORY_ORDER
) {
  const params = new URLSearchParams()
  const defaultSort = state.sortBy === defaults.sort
  if (!defaultSort) params.set('sort', state.sortBy)
  if (state.sortDir !== (defaultSort ? defaults.dir : 'asc'))
    params.set('dir', state.sortDir)
  if (state.searchValue) params.set('q', state.searchValue)
  for (const [key, value] of Object.entries(state.filters)) {
    if (value !== 'all') params.set(key, value)
  }
  if (state.index) params.set('page', String(state.index + 1))
  return params.toString()
}

const compareText = new Intl.Collator('en', { sensitivity: 'accent' }).compare

export function sortDirectory<Row extends { id: string }>(
  rows: Row[],
  value: (row: Row) => SortValue,
  direction: SortDirection
) {
  return rows.toSorted((a, b) => {
    const left = value(a)
    const right = value(b)
    // Keep unavailable values last in both directions.
    if (left === null || right === null) {
      return Number(left === null) - Number(right === null)
    }
    const order =
      typeof left === 'number' && typeof right === 'number'
        ? left - right
        : compareText(String(left), String(right))
    const result = order || a.id.localeCompare(b.id)
    return direction === 'asc' ? result : -result
  })
}

export function searchDirectory<Row>(
  rows: Row[],
  search: string,
  values: (row: Row) => unknown[]
) {
  const query = search.trim().toLowerCase()
  if (!query) return rows
  return rows.filter((row) =>
    values(row).some((value) =>
      String(value ?? '')
        .toLowerCase()
        .includes(query)
    )
  )
}

export function filterDirectory<Row>(
  rows: Row[],
  filters: RowFilter<Row>[],
  selected: Record<string, string>
) {
  const active = filters.filter(({ key }) => selected[key])
  const matches = rows.filter((row) =>
    active.every(({ key, matches }) => matches(row, selected[key]))
  )
  // Each menu counts search results before its own filter is applied.
  const counts: Record<string, Record<string, number>> = {}
  for (const filter of filters) {
    const others = active.filter((other) => other !== filter)
    const candidates = others.length
      ? rows.filter((row) =>
          others.every(({ key, matches }) => matches(row, selected[key]))
        )
      : rows
    counts[filter.key] = {}
    for (const { value } of filter.items) {
      counts[filter.key][value] =
        value === 'all'
          ? candidates.length
          : candidates.reduce(
              (total, row) => total + Number(filter.matches(row, value)),
              0
            )
    }
  }
  return { matches, counts }
}

export function columnMaxima<Row, Sort extends string>(
  rows: Row[],
  columns: readonly TableColumn<Sort>[],
  value: (row: Row, field: Sort) => unknown
) {
  const maxima: Partial<Record<Sort, number>> = {}
  for (const { sort, numeric } of columns) {
    if (!numeric) continue
    let maximum = 0
    for (const row of rows) {
      const count = value(row, sort)
      if (typeof count === 'number' && count > maximum) maximum = count
    }
    maxima[sort] = maximum
  }
  return maxima
}

export function directoryPage<Row>(rows: Row[], index: number) {
  const last = Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1)
  const offset = Math.min(index, last) * PAGE_SIZE
  return { offset, visible: rows.slice(offset, offset + PAGE_SIZE) }
}
