import { pushState, replaceState } from '$app/navigation'
import { resolve } from '$app/paths'
import { page } from '$app/state'

export function directoryQuery() {
  return page.state.directoryQuery ?? page.url.search
}

export function navigateDirectory(
  path: '/users' | '/organizations' | '/domains',
  query: string,
  replace: boolean
) {
  const url = resolve(query ? (`${path}?${query}` as const) : path)
  const state = { directoryQuery: query }
  if (replace) replaceState(url, state)
  else pushState(url, state)
}
