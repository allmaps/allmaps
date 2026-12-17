import { describe, expect, it, vi } from 'vitest'
import {
  domainDirectory,
  domainTableState,
  domainTableQuery,
  type StatisticsDomain
} from '../src/lib/domains.js'
import { load } from '../src/routes/domains/+page.server.js'
import { restFetch } from '../src/lib/server/rest.js'

vi.mock('../src/lib/server/rest.js', () => ({ restFetch: vi.fn() }))

const organization = { id: 'one', name: 'University Library' }
const first: StatisticsDomain = {
  domain: 'first.example',
  organization,
  images: 4,
  maps: 2,
  manifests: 1,
  georeferencedPercentage: 75
}
const second: StatisticsDomain = {
  ...first,
  domain: 'second.example',
  organization: null,
  images: 20,
  manifests: 0,
  georeferencedPercentage: 10
}
const manifest: StatisticsDomain = {
  ...first,
  domain: 'catalog.example',
  organization: null,
  images: 0,
  maps: 0,
  georeferencedPercentage: null,
  manifests: 12
}
const domains = [second, manifest, first]

describe('domain directory URLs', () => {
  it('round trips the directory filters, search, ordering and one-based page', () => {
    const query =
      'sort=organization&dir=desc&q=A%26B+Library&kind=manifest&link=linked&page=3'
    const state = domainTableState('?' + query)
    expect(state).toEqual({
      kind: 'manifest',
      link: 'linked',
      searchValue: 'A&B Library',
      sortBy: 'organization',
      sortDir: 'desc',
      index: 2
    })
    expect(domainTableQuery(state, { index: 2 })).toBe(query)
    expect(domainTableState(domainTableQuery(state, { index: 3 }))).toEqual({
      ...state,
      index: 3
    })
  })

  it('resets the page for searches, filters and sorting', () => {
    const state = domainTableState('link=unlinked&page=4')
    expect(domainTableQuery(state, { searchValue: 'city' })).toBe(
      'q=city&link=unlinked'
    )
    expect(domainTableQuery(state, { link: 'all' })).toBe('')
    expect(domainTableQuery(state, { sortBy: 'domain', sortDir: 'asc' })).toBe(
      'sort=domain&link=unlinked'
    )
    expect(domainTableQuery(state, { sortDir: 'asc' })).toBe(
      'dir=asc&link=unlinked'
    )
    expect(domainTableState('dir=asc').sortDir).toBe('asc')
  })

  it('keeps search and link status when switching kinds and selects the relevant count', () => {
    const image = domainTableState(
      'sort=maps&dir=desc&q=maps&link=unlinked&page=2'
    )
    const query = domainTableQuery(image, { kind: 'manifest' })
    expect(query).toBe('q=maps&kind=manifest&link=unlinked')
    const manifest = domainTableState(query)
    expect(manifest).toMatchObject({
      sortBy: 'manifests',
      sortDir: 'desc',
      index: 0
    })
    expect(domainTableQuery(manifest, { kind: 'image' })).toBe(
      'q=maps&link=unlinked'
    )
  })

  it('ignores unknown filters and columns from the other kind', () => {
    const defaults = domainTableState('')
    expect(defaults).toEqual({
      kind: 'image',
      link: 'all',
      searchValue: '',
      sortBy: 'images',
      sortDir: 'desc',
      index: 0
    })
    for (const sort of ['manifests', 'toString', '__proto__', 'unknown']) {
      expect(
        domainTableState('kind=x&link=no&dir=bad&page=-1&sort=' + sort)
      ).toEqual(defaults)
    }
    expect(domainTableState('kind=manifest&sort=maps&page=1.5')).toMatchObject({
      kind: 'manifest',
      sortBy: 'manifests',
      sortDir: 'desc',
      index: 0
    })
  })
})

describe('domains', () => {
  it('filters within the selected kind, including a host serving both kinds', () => {
    expect(
      domainDirectory(domains, 'image', ' EXAMPLE ', 'linked', 'images', 'desc')
    ).toEqual({
      rows: [first],
      counts: { all: 2, linked: 1, unlinked: 1 }
    })
    expect(
      domainDirectory(
        domains,
        'manifest',
        'library',
        'all',
        'manifests',
        'desc'
      ).rows
    ).toEqual([first])
    expect(
      domainDirectory(domains, 'manifest', '', 'all', 'manifests', 'desc').rows
    ).toEqual([manifest, first])
    expect(
      domainDirectory(domains, 'image', '', 'unlinked', 'domain', 'asc').rows
    ).toEqual([second])
    expect(
      domainDirectory(domains, 'image', 'library', 'unlinked', 'domain', 'asc')
        .rows
    ).toEqual([])
  })

  it('sorts numerically with a stable domain tie-breaker', () => {
    expect(
      domainDirectory(
        domains,
        'image',
        '',
        'all',
        'georeferencedPercentage',
        'desc'
      ).rows
    ).toEqual([first, second])
    expect(
      domainDirectory(domains, 'image', '', 'all', 'images', 'desc').rows
    ).toEqual([second, first])
    expect(
      domainDirectory(domains, 'image', '', 'all', 'images', 'asc').rows
    ).toEqual([first, second])
    expect(
      domainDirectory(domains, 'image', '', 'all', 'maps', 'desc').rows
    ).toEqual([first, second])
  })

  it('only loads the directory with domain access', async () => {
    const setHeaders = vi.fn()
    const event = (canViewDomains: boolean) =>
      ({
        parent: async () => ({ canViewDomains }),
        setHeaders
      }) as unknown as Parameters<typeof load>[0]
    await expect(load(event(false))).rejects.toMatchObject({
      status: 303,
      location: '/'
    })
    expect(restFetch).not.toHaveBeenCalled()
    vi.mocked(restFetch).mockResolvedValue({ domains })
    await expect(load(event(true))).resolves.toEqual({ domains })
    expect(restFetch).toHaveBeenCalledWith('/statistics/domains')
    expect(setHeaders).toHaveBeenCalledWith({
      'cache-control': 'private, no-store'
    })
  })
})
