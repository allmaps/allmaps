import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { z } from 'zod'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { and, eq } from 'drizzle-orm'

import { impersonationConsoleOrigin } from '@allmaps/env/better-auth'
import type { BetterAuthEnv } from '@allmaps/env'
import { generateRandomId } from '@allmaps/id/sync'

import {
  anonymous,
  openAPI,
  admin,
  organization,
  emailOTP,
  lastLoginMethod,
  oAuthProxy
} from 'better-auth/plugins'
import { reserveEmailOtpSend } from './email-otp.js'
import {
  adminAc,
  defaultAc,
  defaultRoles,
  userAc
} from 'better-auth/plugins/admin/access'
import {
  adminAc as organizationOwnerAc,
  memberAc
} from 'better-auth/plugins/organization/access'
import { getOAuthProxyConfiguration } from './oauth-proxy.js'

export { getOAuthProxyConfiguration } from './oauth-proxy.js'

import { createCliAuthOptions } from './cli-auth.js'
import type { Db } from './db.js'
import * as authSchema from './schema/auth.js'
import { lists as listsSchema } from './schema/lists.js'

const emailDeliveryFailed = Symbol('emailDeliveryFailed')

type AuthSettings = Omit<BetterAuthEnv, 'DATABASE_URL'>

export type AuthOptions = {
  rateLimitEnabled?: boolean
  ipAddressHeaders?: string[]
  emailOtpAdminOnly?: boolean
  sendSignInCode?: (message: {
    email: string
    otp: string
    expiresIn: number
  }) => Promise<void>
}

export function createAuth(
  env: AuthSettings,
  db: Db,
  {
    sendSignInCode,
    rateLimitEnabled,
    ipAddressHeaders,
    emailOtpAdminOnly
  }: AuthOptions = {}
) {
  const baseURL = env.BETTER_AUTH_URL
  const proxy = getOAuthProxyConfiguration(env)
  const previewProxy = proxy && proxy.currentURL !== proxy.productionURL
  const trustedOrigins = proxy?.trustedOrigins ?? [
    'https://*.allmaps.org',
    'http://localhost:*'
  ]

  const impersonationOrigin =
    env.BETTER_AUTH_COOKIE_PREFIX === 'allmaps'
      ? null
      : impersonationConsoleOrigin(baseURL, env.PUBLIC_IMPERSONATION_ORIGIN)
  const impersonationPaths = [
    '/admin/impersonate-user',
    '/admin/stop-impersonating'
  ]
  const hostname = new URL(baseURL).hostname
  const useAllmapsCookieDomain = hostname.endsWith('.allmaps.org')

  const cliAuth = createCliAuthOptions(env.BETTER_AUTH_DEVICE_VERIFICATION_URL)

  const auth = betterAuth({
    baseURL,
    secret: env.BETTER_AUTH_SECRET,
    basePath: '/auth',
    // Organization writes use the REST API's shared authorization and validation.
    disabledPaths: [
      ...(impersonationOrigin ? [] : impersonationPaths),
      '/organization/create',
      '/organization/update',
      '/organization/delete',
      '/organization/update-member-role',
      '/organization/remove-member',
      '/organization/leave',
      '/organization/invite-member',
      '/organization/cancel-invitation',
      '/organization/accept-invitation',
      '/organization/reject-invitation'
    ],
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: authSchema,
      usePlural: true
    }),
    account: {
      storeStateStrategy: 'database',
      accountLinking: {
        enabled: true,
        disableImplicitLinking: false,
        // Require provider-verified emails instead of bypassing verification.
        trustedProviders: [],
        allowDifferentEmails: false,
        allowUnlinkingAll: false,
        updateUserInfoOnLink: false
      }
    },
    user: {
      fields: {
        name: 'fullName'
      },
      additionalFields: {
        slug: {
          required: false,
          type: 'string'
        }
      }
    },
    advanced: {
      ipAddress: { ipAddressHeaders },
      cookiePrefix: env.BETTER_AUTH_COOKIE_PREFIX,
      crossSubDomainCookies: useAllmapsCookieDomain
        ? { enabled: true, domain: 'allmaps.org' }
        : { enabled: false },
      trustedOrigins,
      database: {
        generateId: (options) => {
          if (
            options.model === 'user' ||
            options.model === 'users' ||
            options.model === 'organization' ||
            options.model === 'organizations'
          ) {
            return generateRandomId()
          }

          // UUIDs for session, account, verification
          return crypto.randomUUID()
        }
      }
    },
    socialProviders: {
      ...(env.GITHUB_CLIENT_ID && (env.GITHUB_CLIENT_SECRET || previewProxy)
        ? {
            github: {
              clientId: env.GITHUB_CLIENT_ID,
              clientSecret: env.GITHUB_CLIENT_SECRET,
              mapProfileToUser: (profile) => ({
                slug: profile.login.toLowerCase()
              })
            }
          }
        : {}),
      ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
              // Google has no username. Use an opaque, valid Allmaps slug.
              mapProfileToUser: () => ({
                slug: `user-${generateRandomId(32)}`
              })
            }
          }
        : {})
    },
    trustedOrigins,
    rateLimit: { enabled: rateLimitEnabled },
    hooks: {
      before: createAuthMiddleware(async (context) => {
        const path = context.path
        if (path && impersonationPaths.includes(path)) {
          if (!impersonationOrigin) throw new APIError('NOT_FOUND')
          if (context.request?.headers.get('origin') !== impersonationOrigin) {
            throw new APIError('FORBIDDEN')
          }
        }
        const sendingCode = path === '/email-otp/send-verification-otp'
        const signingIn = path === '/sign-in/email-otp'
        if (path?.startsWith('/email-otp/') && !sendingCode) {
          throw new APIError('NOT_FOUND')
        }
        if (!sendingCode && !signingIn) return
        if (!sendSignInCode) throw new APIError('NOT_FOUND')
        if (sendingCode && context.body?.type !== 'sign-in') {
          throw new APIError('BAD_REQUEST', { message: 'Unsupported OTP type' })
        }
        const result = z
          .email()
          .max(254)
          .safeParse(
            typeof context.body?.email === 'string'
              ? context.body.email.trim().toLowerCase()
              : undefined
          )
        if (!result.success) {
          throw new APIError('BAD_REQUEST', {
            message: 'Invalid email address'
          })
        }
        // Reserve before checking the role so send throttling is the same for
        // every valid mailbox and never invalidates an already-issued code.
        if (sendingCode && !(await reserveEmailOtpSend(db, result.data))) {
          context.setHeader('Retry-After', '60')
          throw new APIError('TOO_MANY_REQUESTS', {
            message: 'Please wait a minute before requesting another code'
          })
        }
        if (emailOtpAdminOnly) {
          const [adminUser] = await db
            .select({ id: authSchema.users.id })
            .from(authSchema.users)
            .where(
              and(
                eq(authSchema.users.email, result.data),
                eq(authSchema.users.role, 'admin')
              )
            )
            .limit(1)
          if (!adminUser) {
            // Return the usual public responses without exposing admin emails.
            if (sendingCode) return context.json({ success: true })
            throw new APIError('BAD_REQUEST', {
              code: 'INVALID_OTP',
              message: 'Invalid OTP'
            })
          }
        }
        context.body.email = result.data
        if (signingIn) delete context.body.slug
      }),
      after: createAuthMiddleware(async (context) => {
        if (Reflect.get(context.context, emailDeliveryFailed)) {
          throw new APIError('SERVICE_UNAVAILABLE', {
            message: 'Unable to send your code. Please try again in a minute.'
          })
        }
      })
    },
    plugins: [
      lastLoginMethod({
        cookieName: `allmaps.last_login.${hostname}`,
        customResolveMethod: (context) =>
          context.path === '/sign-in/email-otp' ? 'email-otp' : null
      }),
      emailOTP({
        otpLength: 6,
        expiresIn: 600,
        allowedAttempts: 5,
        storeOTP: 'hashed',
        disableSignUp: emailOtpAdminOnly,
        async sendVerificationOTP({ email, otp, type }, context) {
          if (!sendSignInCode || type !== 'sign-in') {
            throw new APIError('BAD_REQUEST', {
              message: 'OTP sign-in is unavailable'
            })
          }
          try {
            await sendSignInCode({ email, otp, expiresIn: 600 })
          } catch {
            // Better Auth swallows delivery errors. Carry a flag on this
            // request's context so the after hook can report a failed send.
            if (!context) throw new Error('Email OTP delivery failed')
            context.context.logger.error('Email OTP delivery failed')
            Reflect.set(context.context, emailDeliveryFailed, true)
          }
        }
      }),
      anonymous(),
      openAPI(),
      admin({
        impersonationSessionDuration: 15 * 60,
        roles: {
          ...defaultRoles,
          collaborator: userAc,
          // Account deletion could cascade through the last organization owner.
          admin: defaultAc.newRole({
            ...adminAc.statements,
            user: adminAc.statements.user.filter(
              (action) =>
                action !== 'delete' &&
                (action !== 'impersonate' || !!impersonationOrigin)
            )
          })
        },
        adminRoles: ['admin']
      }),
      organization({
        allowUserToCreateOrganization: false,
        disableOrganizationDeletion: true,
        creatorRole: 'owner',
        roles: { owner: organizationOwnerAc, member: memberAc },
        schema: {
          organization: {
            additionalFields: {
              homepage: {
                type: 'string',
                required: false,
                input: true
              },
              plan: {
                type: 'string',
                required: false,
                input: false
              },
              displayCollections: {
                type: 'boolean',
                required: false,
                input: true
              },
              location: {
                type: 'json',
                required: false,
                input: true
              }
            }
          }
        }
      }),
      ...(proxy
        ? [
            oAuthProxy({
              productionURL: proxy.productionURL,
              currentURL: proxy.currentURL,
              secret: proxy.secret
            })
          ]
        : []),
      ...cliAuth.plugins
    ] as const,
    session: {
      ...cliAuth.session,
      cookieCache: {
        enabled: true,
        maxAge: 5 * 60 // Cache for 5 minutes
      }
    },
    databaseHooks: {
      ...cliAuth.databaseHooks,
      user: {
        create: {
          before: async (user) => ({
            data: {
              ...user,
              name: user.name || 'Allmaps user',
              ...(!user.slug && !user.isAnonymous
                ? { slug: `user-${generateRandomId(32)}` }
                : {})
            }
          }),
          after: async (user) => {
            await db.insert(listsSchema).values({
              id: generateRandomId(),
              userId: user.id,
              name: 'Starred',
              deletable: false
            })
          }
        }
      }
    }
  })

  return { auth, baseURL, emailOtpEnabled: Boolean(sendSignInCode) }
}

export type BetterAuthContext = ReturnType<typeof createAuth>
