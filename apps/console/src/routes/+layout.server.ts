import { impersonationConsoleOrigin } from '@allmaps/env/better-auth'
import { getConsoleAccess } from '$lib/server/access.js'
import { redirect } from '@sveltejs/kit'
import { getOrganizationId, getUserId } from '$lib/organizations.js'
import { restFetch } from '$lib/server/rest.js'
import type { ConsoleUser } from '$lib/types.js'
import { consoleEnv } from '$lib/server/console-env.js'

import type { LayoutServerLoad } from './$types'

export const load: LayoutServerLoad = async ({ locals, route, url }) => {
  // Tracking url.pathname would also invalidate the layout on query changes.
  const routeId = route.id
  const session = await locals.getConsoleSession()
  const user = session?.user
  const access = getConsoleAccess(user?.role)
  const supportsImpersonation =
    url.origin ===
    impersonationConsoleOrigin(
      consoleEnv.PUBLIC_REST_BASE_URL,
      consoleEnv.PUBLIC_IMPERSONATION_ORIGIN
    )
  const isImpersonating =
    supportsImpersonation && !!session?.session?.impersonatedBy
  const canImpersonate =
    supportsImpersonation && access.isAdmin && !isImpersonating
  // Reuse the current account for navigation, the profile and membership filters.
  // CLI authorization must work independently of the profile endpoint.
  const profile =
    user && !access.canViewAllOrganizations && routeId !== '/cli/login'
      ? await restFetch<ConsoleUser>(
          `/users/${encodeURIComponent(getUserId(user.id))}`
        )
      : null
  const memberships = profile?.organizations ?? []
  const canViewOrganizations =
    access.canViewAllOrganizations || memberships.length > 0
  const canListOrganizations =
    access.canViewAllOrganizations || memberships.length > 1
  if (routeId === '/organizations' && memberships.length === 1) {
    const id = getOrganizationId(memberships[0].organization.id)
    redirect(303, `/organizations/${encodeURIComponent(id)}`)
  }
  if (
    !canViewOrganizations &&
    (routeId === '/organizations' || routeId?.startsWith('/organizations/'))
  ) {
    redirect(303, '/')
  }
  return {
    env: consoleEnv,
    session,
    profile,
    canImpersonate,
    isImpersonating,
    ...access,
    canListOrganizations,
    canViewOrganizations
  }
}
