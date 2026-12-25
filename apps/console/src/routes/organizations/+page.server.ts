import { redirect } from '@sveltejs/kit'
import {
  loadOrganizations,
  redirectLegacyDirectory
} from '$lib/server/directory.js'
import { getOrganizationId } from '$lib/organizations.js'

import { restFetch } from '$lib/server/rest.js'
import type { StatisticsOrganizations } from '$lib/types.js'
import type { PageServerLoad } from './$types.js'

export const load: PageServerLoad = async ({ url, parent, setHeaders }) => {
  const { session, profile, canViewAllOrganizations, canViewGlobalStatistics } =
    await parent()
  if (!session?.user) redirect(302, '/')
  redirectLegacyDirectory(url, '/organizations')
  setHeaders({ 'cache-control': 'private, no-store' })
  const organizationIds = canViewAllOrganizations
    ? undefined
    : (profile?.organizations ?? [])
        .map(({ organization }) => getOrganizationId(organization.id))
        .sort()
  const [organizations, snapshot] = await Promise.all([
    loadOrganizations(organizationIds),
    canViewGlobalStatistics
      ? restFetch<StatisticsOrganizations>('/statistics/organizations').catch(
          () => null
        )
      : null
  ])
  const counts = new Map(snapshot?.organizations.map((row) => [row.id, row]))
  return {
    statisticsUnavailable: canViewGlobalStatistics && !snapshot,
    organizations: organizations.map((organization) => {
      if (!snapshot) return { ...organization, statistics: undefined }
      // Organizations with no domains in the snapshot have no activity.
      const {
        maps = 0,
        images = 0,
        georeferencedImages = 0
      } = counts.get(getOrganizationId(organization.id)) ?? {}
      return {
        ...organization,
        statistics: {
          maps,
          images,
          georeferencedPercentage: images
            ? (100 * georeferencedImages) / images
            : null
        }
      }
    })
  }
}
