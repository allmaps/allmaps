import { isHttpError, redirect } from '@sveltejs/kit'
import { restFetch } from '$lib/server/rest.js'
import type { StatisticsDomain } from '$lib/domains.js'
import type { PageServerLoad } from './$types'

export const load: PageServerLoad = async ({ parent, setHeaders }) => {
  const { canViewDomains } = await parent()
  if (!canViewDomains) redirect(303, '/')
  setHeaders({ 'cache-control': 'private, no-store' })
  try {
    const { domains } = await restFetch<{ domains: StatisticsDomain[] }>(
      '/statistics/domains'
    )
    return { domains }
  } catch (issue) {
    if (!isHttpError(issue, 503)) throw issue
    return { domains: null }
  }
}
