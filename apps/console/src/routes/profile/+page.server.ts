import { redirect } from '@sveltejs/kit'
import { getUserId } from '$lib/organizations.js'
import { restFetch } from '$lib/server/rest.js'
import type { ConsoleUser } from '$lib/types.js'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ parent, setHeaders }) => {
  const { session, profile, canViewOrganizations, isAdmin } = await parent()
  if (!session?.user || !canViewOrganizations) redirect(303, '/')

  const userId = encodeURIComponent(getUserId(session.user.id))
  if (isAdmin) redirect(302, `/users/${userId}`)

  setHeaders({ 'cache-control': 'private, no-store' })
  return { user: profile ?? (await restFetch<ConsoleUser>(`/users/${userId}`)) }
}
