import { t } from 'elysia'
import { and, eq } from 'drizzle-orm'

import type { BetterAuthContext } from '@allmaps/db/auth'
import * as authSchema from '@allmaps/db/schema/auth'
import type { LoginMethod } from '@allmaps/types'

import { ResponseError } from '../shared/errors.js'
import { createElysia } from './app.js'
import { setCacheControl } from './cache.js'
import { redirect } from './response.js'
import {
  canImportIiif,
  isSignedInUser,
  isOrganizationManager,
  getUserLimitRole,
  getOrganizationPermissions
} from '../shared/permissions.js'
import {
  isOrganizationPlan,
  ORGANIZATION_PLANS_WITH_ELEVATED_LIMITS
} from '../shared/tiers.js'

import type { UserRole } from '../shared/limits.js'

type OrganizationReference = {
  id?: string
  slug?: string
}

function copySetCookieHeader(
  response: Response,
  set: { headers: Record<string, string | number> }
) {
  const cookies = response.headers.get('Set-Cookie')
  if (cookies) {
    set.headers['Set-Cookie'] = cookies
  }
}

export function createBetterAuthPlugin<TEnv = Record<string, unknown>>(
  betterAuth: BetterAuthContext
) {
  const { auth } = betterAuth

  return createElysia<TEnv>({ name: 'better-auth' })
    .derive({ as: 'global' }, ({ db, request: { headers } }) => {
      const readSession = (disableCookieCache = false) =>
        auth.api.getSession({ headers, query: { disableCookieCache } })
      let cachedSession: ReturnType<typeof readSession> | undefined
      let currentSession: ReturnType<typeof readSession> | undefined

      // Share reads within this request only. A fresh result takes precedence
      // over cookie cache, including when the session has been revoked.
      const getOptionalSession = () =>
        currentSession ?? (cachedSession ??= readSession())
      const getCurrentSession = async () => {
        const session = await (currentSession ??= readSession(true))
        return isSignedInUser(session?.user) ? session : null
      }

      const hasOrganizationPlanMembership = async (
        userId: string,
        organization: OrganizationReference,
        ownerOnly = false
      ): Promise<boolean> => {
        if (!organization.id && !organization.slug) {
          return false
        }

        const [membership] = await db
          .select({
            plan: authSchema.organizations.plan,
            role: authSchema.members.role
          })
          .from(authSchema.members)
          .innerJoin(
            authSchema.organizations,
            eq(authSchema.members.organizationId, authSchema.organizations.id)
          )
          .where(
            and(
              eq(authSchema.members.userId, userId),
              organization.id
                ? eq(authSchema.organizations.id, organization.id)
                : eq(authSchema.organizations.slug, organization.slug!)
            )
          )
          .limit(1)

        return Boolean(
          (!ownerOnly || membership?.role === 'owner') &&
          membership?.plan &&
          isOrganizationPlan(membership.plan) &&
          ORGANIZATION_PLANS_WITH_ELEVATED_LIMITS.has(membership.plan)
        )
      }

      return {
        getOptionalSession,
        getCurrentSession,
        getOrganizationAccess: async (organizationId: string) => {
          const session = await getCurrentSession()
          const member =
            session?.user.id && !isOrganizationManager(session.user.role)
              ? await db.query.members.findFirst({
                  columns: { role: true },
                  where: {
                    organizationId: { eq: organizationId },
                    userId: { eq: session.user.id }
                  }
                })
              : undefined

          return {
            session,
            permissions: getOrganizationPermissions(
              session?.user.role,
              member?.role
            )
          }
        },
        getLimitRole: async (current = false): Promise<UserRole> => {
          const session = await (current
            ? getCurrentSession()
            : getOptionalSession())
          return getUserLimitRole(session?.user)
        },
        getOrganizationLimitRole: async (
          organization: OrganizationReference,
          current = false
        ): Promise<UserRole> => {
          const session = await (current
            ? getCurrentSession()
            : getOptionalSession())
          const userRole = getUserLimitRole(session?.user)

          if (userRole === 'admin' || userRole === 'collaborator') {
            return userRole
          }

          if (
            !session ||
            !isSignedInUser(session.user) ||
            (!organization.id && !organization.slug)
          ) {
            return 'public'
          }

          return (await hasOrganizationPlanMembership(
            session.user.id,
            organization
          ))
            ? 'organizationPlanMember'
            : 'user'
        },
        getOrganizationIiifImportAccess: async (
          organization: OrganizationReference
        ) => {
          const session = await getCurrentSession()

          const unrestricted = canImportIiif(session?.user)
          return {
            canImport:
              unrestricted ||
              Boolean(
                session &&
                (await hasOrganizationPlanMembership(
                  session.user.id,
                  organization,
                  true
                ))
              ),
            restrictDomains: !unrestricted
          }
        }
      }
    })
    .macro({
      auth: {
        async resolve({ getCurrentSession, status }) {
          const session = await getCurrentSession()
          if (!session) return status(401, { error: 'Unauthorized' })
          return session
        }
      }
    })
    .macro('organizationManager', {
      auth: true,
      beforeHandle({ user, status }) {
        if (!isOrganizationManager(user.role)) {
          return status(403, { error: 'Forbidden' })
        }
      }
    })
    .macro('importIiif', { organizationManager: true })
    .macro('admin', {
      auth: true,
      beforeHandle({ user, status }) {
        if (user.role !== 'admin') {
          return status(401, { error: 'Unauthorized' })
        }
      }
    })
    .as('global')
}

export function createBetterAuthRoutes<TEnv = Record<string, unknown>>(
  betterAuth: BetterAuthContext
) {
  const { auth, baseURL } = betterAuth

  return createElysia<TEnv>({ name: 'better-auth-routes' })
    .mount(auth.handler)
    .get(
      '/login/:provider',
      async ({ set, query, request, params: { provider } }) => {
        setCacheControl(set, 'private-no-store')
        const providerName = provider === 'github' ? 'GitHub' : 'Google'
        if (!auth.options.socialProviders[provider])
          throw new ResponseError(
            `${providerName} login is not configured`,
            404
          )
        const callbackURL = query.returnTo ?? '/'
        const context = await auth.$context
        if (
          !context.isTrustedOrigin(callbackURL, { allowRelativePaths: true })
        ) {
          throw new ResponseError('Invalid return URL', 403)
        }

        const result = await auth.handler(
          new Request(`${baseURL}/auth/sign-in/social`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(request.headers.has('cf-connecting-ip')
                ? {
                    'cf-connecting-ip': request.headers.get('cf-connecting-ip')!
                  }
                : {})
            },
            body: JSON.stringify({
              provider,
              callbackURL
            })
          })
        )

        if (!result.ok) return result

        const data = (await result.json()) as { url?: string }

        if (data.url) {
          const response = redirect(data.url)
          for (const cookie of result.headers.getSetCookie()) {
            response.headers.append('Set-Cookie', cookie)
          }
          return response
        }

        throw new ResponseError(`Failed to get ${providerName} OAuth URL`, 502)
      },
      {
        params: t.Object({
          provider: t.Union([t.Literal('github'), t.Literal('google')], {
            description: 'OAuth provider configured on this API server.',
            examples: ['github']
          })
        }),
        query: t.Object({
          returnTo: t.Optional(
            t.String({
              description:
                'Destination after redirect. Defaults to the API root.',
              examples: ['/']
            })
          )
        }),
        detail: {
          summary: 'Login with GitHub or Google',
          description:
            'Start browser sign-in with a configured GitHub or Google provider. Use `returnTo` to choose a trusted destination after sign-in. For example, `GET /login/github?returnTo=%2F`.',
          tags: ['Authentication']
        }
      }
    )
    .get(
      '/logout',
      async ({ request, set, query }) => {
        setCacheControl(set, 'private-no-store')
        const callbackURL = query.returnTo ?? '/'

        const signOutResult = await auth.handler(
          new Request(`${baseURL}/auth/sign-out`, {
            method: 'POST',
            headers: request.headers
          })
        )

        copySetCookieHeader(signOutResult, set)
        return redirect(callbackURL)
      },
      {
        query: t.Object({
          returnTo: t.Optional(
            t.String({
              description:
                'Destination after redirect. Defaults to the API root.',
              examples: ['/']
            })
          )
        }),
        detail: {
          summary: 'Logout',
          description:
            'Sign out of the browser session and redirect to `returnTo`. The default destination is `/`. For example, `GET /logout?returnTo=%2F`.',
          tags: ['Authentication']
        }
      }
    )
}

export function getLoginProviders(
  { auth }: BetterAuthContext,
  baseURL: string
) {
  return (['github', 'google'] as const)
    .filter((provider) => auth.options.socialProviders[provider])
    .map((provider) => ({
      provider,
      url: `${baseURL}/login/${provider}`
    }))
}

export function getLoginMethods(
  betterAuth: BetterAuthContext,
  baseURL: string
): LoginMethod[] {
  const methods: LoginMethod[] = getLoginProviders(betterAuth, baseURL).map(
    (provider) => ({ type: 'oauth', ...provider })
  )
  if (betterAuth.emailOtpEnabled) methods.push({ type: 'email-otp' })
  return methods
}
