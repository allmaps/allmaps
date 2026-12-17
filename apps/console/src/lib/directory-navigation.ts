import { pushState, replaceState } from '$app/navigation'
import { resolve } from '$app/paths'
import { page } from '$app/state'
import type { ResolvedPathname } from '$app/types'

type DirectoryPath = '/users' | '/organizations' | '/domains'

export type DirectoryBack = { path: DirectoryPath; href: ResolvedPathname }

export function directoryQuery() {
  return page.state.directoryQuery ?? page.url.search
}

export function navigateDirectory(
  path: DirectoryPath,
  query: string,
  replace: boolean
) {
  const url = resolve(query ? (`${path}?${query}` as const) : path)
  const state = { directoryQuery: query }
  if (replace) replaceState(url, state)
  else pushState(url, state)
}

export function directoryDetail(href: ResolvedPathname, from: DirectoryPath) {
  const params = new URLSearchParams(directoryQuery())
  params.set('from', from.slice(1))
  return `${href}?${params}` as ResolvedPathname
}

export function directoryBack(
  fallback: '/users' | '/organizations',
  canViewDomains = false
): DirectoryBack {
  const params = new URLSearchParams(page.url.search)
  const from = params.get('from')
  const path =
    fallback === '/organizations' && canViewDomains && from === 'domains'
      ? '/domains'
      : fallback
  if (from !== path.slice(1)) return { path, href: resolve(path) }

  params.delete('from')
  const href = resolve(params.size ? (`${path}?${params}` as const) : path)
  return { path, href }
}
