import {
  createPagination,
  getUserLimitRole,
  paginationQueryProperties,
  paginationDetail,
  setCacheControl
} from '@allmaps/api-shared'
import { t } from 'elysia'

import {
  apiExamples,
  directoryOrderingSchema
} from '@allmaps/api-shared/elysia'
import { USER_SORT_FIELDS } from '@allmaps/api-shared/ordering'
import type { BetterAuthContext } from '@allmaps/db/auth'
import { createElysia, createBetterAuthPlugin, error } from '../elysia.js'
import {
  sessionSecurity,
  authenticatedDetail,
  organizationOwnerDetail,
  directoryLimitSchema
} from '../openapi.js'
import {
  queryAdminOrganizationById,
  queryUserWithOrganizationsById,
  changeOrganizationMember,
  queryOrganizationMembersById,
  queryUserByEmail,
  queryUsers
} from '@allmaps/api-shared/db'
import type { RestEnv } from '@allmaps/env/rest'

const Role = t.Union([t.Literal('owner'), t.Literal('member')])

export function createAuthRoutes(env: RestEnv, betterAuth: BetterAuthContext) {
  const { auth } = betterAuth

  return createElysia({
    name: 'auth-routes'
  })
    .use(createBetterAuthPlugin(betterAuth))
    .get(
      '/users',
      async ({ request, db, env, query, set, user }) => {
        const userRole = getUserLimitRole(user)
        setCacheControl(set, 'private-no-store')
        const pagination =
          query.cursor === undefined
            ? undefined
            : await createPagination(
                request,
                set,
                env.BETTER_AUTH_SECRET,
                userRole,
                'users:directory:v2'
              )
        return queryUsers(
          db,
          env.PUBLIC_REST_BASE_URL,
          query.limit,
          true,
          userRole,
          pagination,
          { sort: query.sort, dir: query.dir }
        )
      },
      {
        organizationManager: true,
        query: t.Object({
          limit: directoryLimitSchema,
          ...directoryOrderingSchema(USER_SORT_FIELDS),
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          security: sessionSecurity,
          summary: 'List user accounts',
          description:
            'List Allmaps user accounts in name order by default, including account details and organization memberships. Each membership includes `organization.plan` (null when the organization has no plan). Sort by `role` alphabetically or by `organizations` for membership count. Use `limit` to bound the number of records. Allmaps admins and collaborators only. For example, `GET /users?limit=10`.',
          tags: ['Authentication']
        }
      }
    )
    .get(
      '/users/:userId',
      async ({ db, env, params, getCurrentSession, set, status }) => {
        const session = await getCurrentSession()

        if (
          !session ||
          (session.user.role !== 'admin' && session.user.id !== params.userId)
        ) {
          return status(401, { error: 'Unauthorized' })
        }

        setCacheControl(set, 'private-no-store')
        const user = await queryUserWithOrganizationsById(
          db,
          env.PUBLIC_REST_BASE_URL,
          params.userId
        )

        if (!user) {
          error(404, `User not found: ${params.userId}`)
        }

        return user
      },
      {
        params: t.Object({
          userId: t.String({
            description:
              'Allmaps user ID. Use the final path segment of the user URL.',
            examples: [apiExamples.exampleId]
          })
        }),
        detail: {
          summary: 'Get a user account',
          description:
            'Retrieve account details and organization memberships for the signed-in user. Allmaps admins can retrieve other accounts. To look up your own account, use the `user.id` URL returned by an authenticated `GET /`.',
          tags: ['Authentication'],
          security: authenticatedDetail.security
        }
      }
    )
    .get(
      '/organizations/:organizationId/users',
      async ({ db, env, params, set, status, getOrganizationAccess }) => {
        setCacheControl(set, 'private-no-store')
        const { permissions } = await getOrganizationAccess(
          params.organizationId
        )
        if (!permissions.canView) return status(403, { error: 'Forbidden' })
        return queryOrganizationMembersById(
          db,
          env.PUBLIC_REST_BASE_URL,
          params.organizationId
        )
      },
      {
        auth: true,
        params: t.Object({
          organizationId: t.String({
            description: 'Allmaps organization ID.',
            examples: [apiExamples.bnfOrganizationId]
          })
        }),
        detail: {
          ...organizationOwnerDetail,
          summary: 'List organization members',
          description:
            'List organization memberships with user details and roles. Organization members, Allmaps collaborators, and admins can read the list.',
          tags: ['Authentication']
        }
      }
    )
    .post(
      '/organizations/:organizationId/users',
      async ({ db, body, params, set, status, getOrganizationAccess }) => {
        setCacheControl(set, 'private-no-store')
        const { permissions } = await getOrganizationAccess(
          params.organizationId
        )
        if (!permissions.canManageMembers)
          return status(403, { error: 'Forbidden' })
        const { email, role } = body
        if (role === 'owner' && !permissions.canAssignOwner) {
          return status(403, {
            error: 'Only Allmaps admins and collaborators can assign owners'
          })
        }

        const organization = await queryAdminOrganizationById(
          db,
          params.organizationId
        )
        if (!organization) {
          return status(404, { error: 'Organization not found' })
        }

        const user = await queryUserByEmail(db, email)
        if (!user) {
          return status(404, { error: 'User not found' })
        }

        return auth.api.addMember({
          body: {
            userId: user.id,
            role: role || 'member',
            organizationId: organization.id
          }
        })
      },
      {
        auth: true,
        params: t.Object({
          organizationId: t.String({
            description: 'Allmaps organization ID.',
            examples: [apiExamples.exampleId]
          })
        }),
        body: t.Object(
          {
            email: t.String({
              description: 'Email address of an existing Allmaps account.',
              examples: ['cartographer@example.org']
            }),
            role: t.Optional(Role)
          },
          { examples: [{ email: 'cartographer@example.org', role: 'member' }] }
        ),
        detail: {
          ...organizationOwnerDetail,
          summary: 'Add an organization member',
          description:
            'Add an existing Allmaps account by email. The default role is `member`. Assigning `owner` requires an Allmaps admin or collaborator.',
          tags: ['Authentication']
        }
      }
    )
    .delete(
      '/organizations/:organizationId/users/:userId',
      async ({ db, params, set, user }) => {
        setCacheControl(set, 'private-no-store')
        return changeOrganizationMember(
          db,
          params.organizationId,
          params.userId,
          null,
          user
        )
      },
      {
        auth: true,
        params: t.Object({
          organizationId: t.String({
            description: 'Allmaps organization ID.',
            examples: [apiExamples.exampleId]
          }),
          userId: t.String({
            description:
              'Allmaps user ID. Use the final path segment of the user URL.',
            examples: [apiExamples.exampleId]
          })
        }),
        detail: {
          ...organizationOwnerDetail,
          summary: 'Remove an organization member',
          description:
            'Remove the user’s organization membership. Removing an owner requires an Allmaps admin or collaborator. Removing the last owner returns `409`. A successful response contains `{ "success": true }`.',
          tags: ['Authentication']
        }
      }
    )
    .patch(
      '/organizations/:organizationId/users/:userId',
      async ({ db, body, params, set, user }) => {
        setCacheControl(set, 'private-no-store')
        return changeOrganizationMember(
          db,
          params.organizationId,
          params.userId,
          body.role,
          user
        )
      },
      {
        auth: true,
        params: t.Object({
          organizationId: t.String({
            description: 'Allmaps organization ID.',
            examples: [apiExamples.exampleId]
          }),
          userId: t.String({
            description:
              'Allmaps user ID. Use the final path segment of the user URL.',
            examples: [apiExamples.exampleId]
          })
        }),
        body: t.Object(
          {
            role: Role
          },
          { examples: [{ role: 'owner' }] }
        ),
        detail: {
          ...organizationOwnerDetail,
          summary: 'Update an organization member’s role',
          description:
            'Set a user’s organization role to `member` or `owner`. Managing owners requires an Allmaps admin or collaborator. Demoting the last owner returns `409`.',
          tags: ['Authentication']
        }
      }
    )
}
