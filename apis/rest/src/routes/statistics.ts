import { t } from 'elysia'
import {
  queryStatistics,
  queryStatisticsDomains,
  queryStatisticsOrganizations,
  queryStatisticsHistory,
  queryStatisticsScopes
} from '@allmaps/api-shared/db'
import {
  setCacheControl,
  ResponseError,
  isOrganizationManager
} from '@allmaps/api-shared'
import type { BetterAuthContext } from '@allmaps/db/auth'
import { sessionSecurity } from '../openapi.js'
import { createElysia, createBetterAuthPlugin } from '../elysia.js'

const statisticsDetail = { tags: ['Statistics'], security: sessionSecurity }
const globalDetail = {
  ...statisticsDetail,
  description: 'Admins and collaborators only.'
}
const organizationDetail = {
  ...statisticsDetail,
  description:
    'Members, admins and collaborators. Counts follow the currently configured domains.'
}
const historyQuery = t.Object({
  from: t.String({
    description: 'First UTC day, inclusive. The range is limited to ten years.',
    pattern: '^\\d{4}-\\d{2}-\\d{2}$'
  }),
  through: t.String({
    description: 'Last UTC day, inclusive.',
    pattern: '^\\d{4}-\\d{2}-\\d{2}$'
  }),
  interval: t.Union([
    t.Literal('day'),
    t.Literal('week'),
    t.Literal('month'),
    t.Literal('year')
  ])
})
const organizationParams = t.Object({ organizationId: t.String() })

export function createStatisticsRoutes(betterAuth: BetterAuthContext) {
  return createElysia({ name: 'statistics' })
    .use(createBetterAuthPlugin(betterAuth))
    .onBeforeHandle(({ set }) => setCacheControl(set, 'private-no-store'))
    .get(
      '/statistics/scopes',
      ({ db, user }) =>
        queryStatisticsScopes(
          db,
          isOrganizationManager(user.role) ? undefined : user.id
        ),
      {
        auth: true,
        detail: {
          ...statisticsDetail,
          summary: 'List organizations available for statistics',
          description:
            'All organizations for admins and collaborators, otherwise only memberships.'
        }
      }
    )
    .get('/statistics', ({ db }) => queryStatistics(db), {
      organizationManager: true,
      detail: {
        ...globalDetail,
        summary: 'Get the latest global snapshot'
      }
    })
    .get('/statistics/domains', ({ db }) => queryStatisticsDomains(db), {
      organizationManager: true,
      detail: {
        ...globalDetail,
        summary:
          'List image and manifest domains with their linked organizations',
        description:
          'Admins and collaborators only. Counts use the latest daily snapshot. Images and maps follow the image domain, manifests follow the manifest domain, and organization links are current.'
      }
    })
    .get(
      '/statistics/organizations',
      ({ db }) => queryStatisticsOrganizations(db),
      {
        organizationManager: true,
        detail: {
          ...globalDetail,
          summary:
            'Group the latest snapshot by organization, including unassigned domains'
        }
      }
    )
    .get(
      '/statistics/history',
      ({ db, query }) => queryStatisticsHistory(db, query),
      {
        query: historyQuery,
        organizationManager: true,
        detail: {
          ...globalDetail,
          summary: 'Get global statistics by day, week, month or year'
        }
      }
    )
    .guard(
      {
        auth: true,
        params: organizationParams,
        async beforeHandle({ db, params, getOrganizationAccess }) {
          const { permissions, session } = await getOrganizationAccess(
            params.organizationId
          )
          if (!permissions.canView) throw new ResponseError('Forbidden', 403)
          // Membership already proves the organization exists via its foreign key.
          if (
            isOrganizationManager(session?.user.role) &&
            !(await db.query.organizations.findFirst({
              columns: { id: true },
              where: { id: { eq: params.organizationId } }
            }))
          )
            throw new ResponseError('Organization not found', 404)
        }
      },
      (app) =>
        app
          .get(
            '/organizations/:organizationId/statistics',
            ({ db, params }) => queryStatistics(db, params.organizationId),
            {
              detail: {
                ...organizationDetail,
                summary: 'Get the latest organization snapshot'
              }
            }
          )
          .get(
            '/organizations/:organizationId/statistics/history',
            ({ db, params, query }) =>
              queryStatisticsHistory(db, {
                ...query,
                organizationId: params.organizationId
              }),
            {
              query: historyQuery,
              detail: {
                ...organizationDetail,
                summary:
                  'Get organization statistics by day, week, month or year'
              }
            }
          )
    )
}
