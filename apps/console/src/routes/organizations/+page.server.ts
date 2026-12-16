import { restFetch } from '$lib/server/rest.js'
import { CONSOLE_LIST_LIMIT } from '$lib/limits.js'
import { getOrganizationId } from '$lib/organizations.js'

import type { Organization } from '$lib/types.js'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ parent }) => {
  const { canViewAllOrganizations, profile } = await parent()
  if (canViewAllOrganizations) {
    return {
      organizations: await restFetch<Organization[]>(
        `/organizations?limit=${CONSOLE_LIST_LIMIT}`
      )
    }
  }
  const memberships = profile?.organizations ?? []
  const organizationRequests: Promise<Organization[]>[] = []
  for (
    let offset = 0;
    offset < memberships.length;
    offset += CONSOLE_LIST_LIMIT
  ) {
    const params = new URLSearchParams({ limit: String(CONSOLE_LIST_LIMIT) })
    for (const membership of memberships.slice(
      offset,
      offset + CONSOLE_LIST_LIMIT
    )) {
      params.append('id', getOrganizationId(membership.organization.id))
    }
    organizationRequests.push(
      restFetch<Organization[]>(`/organizations?${params}`)
    )
  }
  return {
    organizations: (await Promise.all(organizationRequests)).flat()
  }
}
