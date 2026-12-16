import { error, isHttpError } from '@sveltejs/kit'
import { restFetch } from '$lib/server/rest.js'
import { loadStatisticsHistory } from '$lib/server/statistics.js'
import { getOrganizationId } from '$lib/organizations.js'
import type { Statistics, StatisticsScope } from '$lib/types.js'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ parent, url, setHeaders }) => {
  const { session, profile, canViewGlobalStatistics, canViewOrganizations } =
    await parent()
  if (!session?.user) return { dashboard: null }

  setHeaders({ 'cache-control': 'private, no-store' })
  if (!canViewOrganizations) return { dashboard: null }

  let organizations: StatisticsScope[]
  if (canViewGlobalStatistics) {
    try {
      organizations = await restFetch<StatisticsScope[]>('/statistics/scopes')
    } catch (issue) {
      if (!isHttpError(issue, 404)) throw issue
      return { dashboard: null, statisticsUnavailable: true }
    }
  } else {
    organizations = (profile?.organizations ?? [])
      .map(({ organization }) => ({
        id: getOrganizationId(organization.id),
        name: organization.name
      }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  }

  const organizationId =
    url.searchParams.get('organization') ??
    (canViewGlobalStatistics ? null : organizations[0].id)
  const organization = organizations.find((item) => item.id === organizationId)
  if (organizationId !== null && !organization)
    error(canViewGlobalStatistics ? 404 : 403, 'Organization unavailable')

  const path = organization
    ? `/organizations/${encodeURIComponent(organization.id)}/statistics`
    : '/statistics'
  const scope = { organizations, organization: organization ?? null }
  let statistics: Statistics
  try {
    statistics = await restFetch<Statistics>(path)
  } catch (issue) {
    if (isHttpError(issue, 404))
      return { dashboard: null, statisticsUnavailable: true }
    if (!isHttpError(issue, 503)) throw issue
    return { dashboard: { ...scope, snapshot: null } }
  }
  const { history, mapTrend } = await loadStatisticsHistory(
    url,
    path,
    statistics
  )
  return {
    dashboard: { ...scope, snapshot: { statistics, history, mapTrend } }
  }
}
