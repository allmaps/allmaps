import { redirect } from '@sveltejs/kit'
import { USER_MAX_LIMIT } from '@allmaps/api-shared/tiers'
import { PAGE_SIZE } from '$lib/table.js'
import type { Organization } from '$lib/types.js'
import { restFetch, restPages } from './rest.js'

export function redirectToDirectory(
  returnTo: string | undefined,
  fallback: string,
  ...alternatives: string[]
): never {
  const allowed = [fallback, ...alternatives]
  if (returnTo && allowed.includes(returnTo.split('?')[0]))
    redirect(303, returnTo)
  redirect(303, fallback)
}

export function redirectLegacyDirectory(
  url: URL,
  path: '/users' | '/organizations'
) {
  if (!url.searchParams.has('cursor') && !url.searchParams.has('offset')) return
  const params = new URLSearchParams(url.search)
  const offset = Number(params.get('offset'))
  params.delete('cursor')
  params.delete('offset')
  if (Number.isSafeInteger(offset) && offset > 0 && offset % PAGE_SIZE === 0)
    params.set('page', String(offset / PAGE_SIZE + 1))
  redirect(303, params.size ? `${path}?${params}` : path)
}

export async function loadOrganizations(organizationIds?: string[]) {
  if (!organizationIds)
    return restFetch<Organization[]>('/organizations?limit=-1')

  // Never send an empty membership filter, which would expose the public list.
  const organizations: Organization[] = []
  for (let start = 0; start < organizationIds.length; start += USER_MAX_LIMIT) {
    const params = new URLSearchParams({ limit: String(USER_MAX_LIMIT) })
    for (const id of organizationIds.slice(start, start + USER_MAX_LIMIT))
      params.append('id', id)
    organizations.push(
      ...(await restPages<Organization>('/organizations', params))
    )
  }
  return organizations
}
