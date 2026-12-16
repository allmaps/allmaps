import { error, isHttpError } from '@sveltejs/kit'
import { restFetch } from '$lib/server/rest.js'
import { loadStatisticsHistory } from '$lib/server/statistics.js'
import { getOrganizationId } from '$lib/organizations.js'
import type {
  Statistics,
  StatisticsOrganizations,
  StatisticsScope
} from '$lib/types.js'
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

  // A treemap selection only filters the charts on the global dashboard.
  const historyId = organization
    ? null
    : url.searchParams.get('historyOrganization')
  const historyOrganization =
    historyId === null
      ? organization
      : organizations.find((item) => item.id === historyId)
  if (historyId !== null && !historyOrganization)
    error(404, 'Organization unavailable')

  function statisticsPath(scope?: StatisticsScope) {
    return scope
      ? `/organizations/${encodeURIComponent(scope.id)}/statistics`
      : '/statistics'
  }
  const path = statisticsPath(organization)
  const scope = {
    organizations,
    organization: organization ?? null,
    historyOrganization: historyOrganization ?? null
  }
  let statistics: Statistics
  try {
    statistics = await restFetch<Statistics>(path)
  } catch (issue) {
    if (isHttpError(issue, 404))
      return { dashboard: null, statisticsUnavailable: true }
    if (!isHttpError(issue, 503)) throw issue
    return { dashboard: { ...scope, snapshot: null } }
  }
  const [{ history, mapTrend }, distribution] = await Promise.all([
    loadStatisticsHistory(
      url,
      path,
      statistics,
      statisticsPath(historyOrganization)
    ),
    organization
      ? null
      : restFetch<StatisticsOrganizations>('/statistics/organizations')
  ])
  return {
    dashboard: {
      ...scope,
      snapshot: { statistics, history, mapTrend, distribution }
    }
  }
}
