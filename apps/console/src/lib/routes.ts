import { resolve } from '$app/paths'

export const routes = {
  home: () => resolve('/'),
  profile: () => resolve('/profile'),
  users: () => resolve('/users'),
  domains: () => resolve('/domains'),
  import: () => resolve('/import'),
  user: (userId: string) => resolve('/users/[userId]', { userId }),
  organizations: () => resolve('/organizations'),
  newOrganization: () => resolve('/organizations/new'),
  organization: (organizationId: string) =>
    resolve('/organizations/[organizationId]', { organizationId }),
  profileLists: () => resolve('/profile/lists'),
  newProfileList: () => resolve('/profile/lists/new'),
  profileList: (listId: string) =>
    resolve('/profile/lists/[listId]', { listId })
}

export function statisticsPath(
  url: URL,
  parameter: 'organization' | 'historyOrganization' | 'view',
  value: string | null
) {
  const search = new URLSearchParams(url.search)
  if (parameter === 'organization') search.delete('historyOrganization')
  if (value) search.set(parameter, value)
  else search.delete(parameter)
  return search.size ? (`/?${search}` as const) : '/'
}
