import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { and, eq } from 'drizzle-orm'

import type { BetterAuthEnv } from '@allmaps/env'
import { generateRandomId } from '@allmaps/id/sync'

import { anonymous, openAPI, admin, organization } from 'better-auth/plugins'

import { getNeonHttpDb } from './db.js'
import type { Db } from './db.js'
import * as authSchema from './schema/auth.js'
import { lists as listsSchema } from './schema/lists.js'

type AuthSettings = Omit<BetterAuthEnv, 'DATABASE_URL'>

export function createAuth(
  env: AuthSettings,
  database: Db
): ReturnType<typeof buildAuth>
export function createAuth(env: BetterAuthEnv): ReturnType<typeof buildAuth>
export function createAuth(
  env: AuthSettings & { DATABASE_URL?: string },
  database?: Db
) {
  if (!database && !env.DATABASE_URL) {
    throw new Error(
      'Authentication requires an explicit database or DATABASE_URL'
    )
  }
  const db =
    database ??
    getNeonHttpDb(
      env.DATABASE_URL!,
      new URL(env.BETTER_AUTH_URL).hostname === 'localhost'
    )
  return buildAuth(env, db)
}

function buildAuth(env: AuthSettings, db: Db) {
  const baseURL = env.BETTER_AUTH_URL

  const hostname = new URL(baseURL).hostname
  const cookieDomain =
    env.BETTER_AUTH_COOKIE_DOMAIN ||
    (hostname.endsWith('.allmaps.org') ? 'allmaps.org' : undefined)
  const trustedOrigins = env.BETTER_AUTH_TRUSTED_ORIGINS
    ? env.BETTER_AUTH_TRUSTED_ORIGINS.split(',').map((origin) => origin.trim())
    : ['https://*.allmaps.org', 'http://localhost:*']

  const auth = betterAuth({
    baseURL,
    secret: env.BETTER_AUTH_SECRET,
    basePath: '/auth',
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: authSchema,
      usePlural: true
    }),
    account: {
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
          type: 'string'
        }
      }
    },
    advanced: {
      cookiePrefix: env.BETTER_AUTH_COOKIE_PREFIX,
      crossSubDomainCookies: cookieDomain
        ? { enabled: true, domain: cookieDomain }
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
      ...(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET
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
    // experimental: { joins: true },
    plugins: [
      anonymous(),
      openAPI(),
      admin(),
      organization({
        allowUserToCreateOrganization: false,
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
                input: true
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
      })
    ],
    session: {
      cookieCache: {
        enabled: true,
        maxAge: 5 * 60 // Cache for 5 minutes
      }
    },
    databaseHooks: {
      user: {
        create: {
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

  // Lineage: anyone signed in with GitHub may edit. Anonymous users, and users
  // without a linked GitHub account, may only read.
  async function getEditor(headers: Headers): Promise<Editor | null> {
    const session = await auth.api.getSession({ headers })

    if (!session || session.user.isAnonymous) {
      return null
    }

    const [account] = await db
      .select({ accountId: authSchema.accounts.accountId })
      .from(authSchema.accounts)
      .where(
        and(
          eq(authSchema.accounts.userId, session.user.id),
          eq(authSchema.accounts.providerId, 'github')
        )
      )
      .limit(1)

    if (!account) {
      return null
    }

    return {
      userId: session.user.id,
      githubId: account.accountId,
      login: session.user.slug ?? null,
      name: session.user.name
    }
  }

  return { auth, baseURL, getEditor }
}

export type Editor = {
  // Allmaps user id
  userId: string
  // GitHub's numeric user id, which never changes
  githubId: string
  // GitHub login (lowercased) at sign-up
  login: string | null
  name: string
}

export type BetterAuthContext = ReturnType<typeof createAuth>
