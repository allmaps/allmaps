import { error, redirect } from '@sveltejs/kit'

import { getUserId } from '$lib/organizations.js'
import { restFetch } from '$lib/server/rest.js'
import { parseResourceId } from '$lib/server/route-params.js'

import type { PageServerLoad } from './$types'
import type { ConsoleUser, ListSummary, Organization } from '$lib/types.js'

export const load: PageServerLoad = async ({ parent, params }) => {
  const userId = parseResourceId(params.userId, 'User')
  const { session, canViewOrganizations, canImpersonate, isAdmin } =
    await parent()
  const sessionUser = session?.user
  const isCurrentUser = sessionUser
    ? getUserId(sessionUser.id) === userId
    : false

  if (!isAdmin) {
    if (isCurrentUser) redirect(303, canViewOrganizations ? '/profile' : '/')
    error(403, 'You do not have access to this user')
  }

  const [user, organizations, lists] = await Promise.all([
    restFetch<ConsoleUser>(`/users/${encodeURIComponent(userId)}`),
    restFetch<Organization[]>('/organizations?limit=-1'),
    isCurrentUser ? restFetch<ListSummary[]>('/lists') : Promise.resolve([])
  ])

  return {
    userId,
    canImpersonateUser:
      canImpersonate &&
      !isCurrentUser &&
      user.role !== 'admin' &&
      !user.banned &&
      !user.isAnonymous,
    isCurrentUser,
    user,
    organizations: organizations.map(({ id, name }) => ({ id, name })),
    lists
  }
}
