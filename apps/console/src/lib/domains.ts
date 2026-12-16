import type { SortDirection } from '@allmaps/api-shared/ordering'
import { tableQuery, tableState, type TableState } from './table.js'
import type { StatisticsScope } from './types.js'

export type StatisticsDomain = {
  domain: string
  organization: StatisticsScope | null
  images: number
  maps: number
  manifests: number
  georeferencedPercentage: number | null
}

export type DomainKind = 'image' | 'manifest'
export type DomainFilter = 'all' | 'linked' | 'unlinked'
export type DomainSort = keyof StatisticsDomain

type DomainTable = Omit<TableState<DomainSort>, 'filters'> & {
  kind: DomainKind
  link: DomainFilter
}

const domainOrder = {
  image: { sort: 'images', dir: 'desc' },
  manifest: { sort: 'manifests', dir: 'desc' }
} as const

export function domainTableState(query: string): DomainTable {
  const params = new URLSearchParams(query)
  const kind = params.get('kind') === 'manifest' ? 'manifest' : 'image'
  const link = params.get('link')
  const { searchValue, sortBy, sortDir, index } = tableState<DomainSort>(
    params,
    kind === 'image'
      ? ['domain', 'organization', 'images', 'maps', 'georeferencedPercentage']
      : ['domain', 'organization', 'manifests'],
    [],
    domainOrder[kind]
  )
  return {
    kind,
    link: link === 'linked' || link === 'unlinked' ? link : 'all',
    searchValue,
    sortBy,
    sortDir,
    index
  }
}

export function domainTableQuery(
  table: DomainTable,
  changes: Partial<DomainTable>
) {
  const next = { ...table, index: 0, ...changes }
  const defaults = domainOrder[next.kind]
  if (next.kind !== table.kind) {
    next.sortBy = defaults.sort
    next.sortDir = defaults.dir
  }
  return tableQuery(
    {
      ...next,
      filters: {
        ...(next.kind === 'manifest' && { kind: next.kind }),
        link: next.link
      }
    },
    defaults
  )
}

export function organizationSlug(name: string) {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .replace(/^(?=\d)/, 'org-')
}

export function domainDirectory(
  domains: StatisticsDomain[],
  kind: DomainKind,
  search: string,
  filter: DomainFilter,
  sort: DomainSort,
  direction: SortDirection
) {
  const query = search.trim().toLowerCase()
  const matches = domains.filter(
    (row) =>
      (kind === 'image' ? row.images : row.manifests) > 0 &&
      (row.domain.toLowerCase().includes(query) ||
        row.organization?.name.toLowerCase().includes(query))
  )
  const linked = matches.filter((row) => row.organization).length
  const counts = {
    all: matches.length,
    linked,
    unlinked: matches.length - linked
  }
  const rows =
    filter === 'all'
      ? matches
      : matches.filter(
          (row) => Boolean(row.organization) === (filter === 'linked')
        )
  rows.sort((a, b) => {
    const difference =
      sort === 'organization'
        ? (a.organization?.name ?? '').localeCompare(
            b.organization?.name ?? '',
            'en'
          )
        : sort === 'domain'
          ? a.domain.localeCompare(b.domain, 'en')
          : (a[sort] ?? 0) - (b[sort] ?? 0)
    return (
      (direction === 'asc' ? difference : -difference) ||
      a.domain.localeCompare(b.domain, 'en')
    )
  })
  return { rows, counts }
}
