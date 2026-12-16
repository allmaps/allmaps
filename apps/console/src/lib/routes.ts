import { resolve } from '$app/paths'

export const routes = {
  home: () => resolve('/'),
  profile: () => resolve('/profile'),
  users: () => resolve('/users'),
  domains: () => resolve('/domains'),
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
