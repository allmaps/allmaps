import type { BetterAuthOptions } from 'better-auth'
import {
  APIError,
  createAuthMiddleware,
  getAuthoritativeSessionFromCtx,
  getSessionFromCtx
} from 'better-auth/api'
import { bearer, deviceAuthorization } from 'better-auth/plugins'

const day = 24 * 60 * 60 * 1000
export const cliSessionMaximumAge = 30 * day
export const cliSessionIdleAge = 7 * day

/** Keep CLI session renewal within the original browser approval's lifetime. */
export function limitCliSessionExpiry(expiresAt: Date, cliExpiresAt: unknown) {
  if (cliExpiresAt === undefined || cliExpiresAt === null) return expiresAt
  const maximum = new Date(cliExpiresAt as string | Date).getTime()
  if (!Number.isFinite(maximum)) throw new Error('Invalid CLI session expiry')
  return new Date(Math.min(expiresAt.getTime(), maximum))
}

export function createCliAuthOptions(verificationUri?: string) {
  return {
    plugins: [
      bearer(),
      {
        id: 'allmaps-cli',
        hooks: {
          before: [
            {
              matcher: (context) =>
                [
                  '/list-sessions',
                  '/admin/list-user-sessions',
                  '/admin/impersonate-user',
                  '/get-access-token',
                  '/refresh-token'
                ].includes(context.path ?? ''),
              handler: createAuthMiddleware(async (context) => {
                const forbidden = () =>
                  new APIError('FORBIDDEN', {
                    message:
                      'Sign in through your browser to access credentials'
                  })
                // These endpoints expose or create credentials outside the CLI
                // session. Require cookie authentication; before hooks cannot
                // yet read the cookie synthesized by the bearer plugin.
                if (
                  context.request?.headers.has('authorization') ||
                  context.headers?.has('authorization')
                ) {
                  throw forbidden()
                }
                // CLI renewal also issues signed cookies. Read the stored
                // session so presenting one cannot bypass this restriction.
                const session = await getAuthoritativeSessionFromCtx(context)
                if (!session && (context.request || context.headers)) {
                  throw new APIError('UNAUTHORIZED', {
                    message:
                      'Sign in through your browser to access credentials'
                  })
                }
                // Temporary sessions cannot issue credentials or start another impersonation.
                if (
                  session?.session.cliExpiresAt != null ||
                  session?.session.impersonatedBy
                )
                  throw forbidden()
              })
            },
            {
              matcher: (context) =>
                Boolean(verificationUri) &&
                [
                  '/device/code',
                  '/device',
                  '/device/approve',
                  '/device/deny'
                ].includes(context.path ?? ''),
              handler: createAuthMiddleware(async (context) => {
                if (context.path === '/device/code') {
                  // Remove abandoned requests as new logins are started.
                  await context.context.adapter.deleteMany({
                    model: 'deviceCode',
                    where: [
                      { field: 'expiresAt', operator: 'lt', value: new Date() }
                    ]
                  })
                  return
                }
                // Approval is a browser action and requires a signed session cookie.
                const session = await getSessionFromCtx(context, {
                  disableCookieCache: true
                })
                if (!session || session.user.isAnonymous) {
                  throw new APIError('UNAUTHORIZED', {
                    message: 'Sign in to approve CLI login'
                  })
                }
                // CLI renewal can issue signed cookies too. Check the session's
                // origin so CLI credentials cannot grant a fresh approval lifetime.
                if (
                  session.session.cliExpiresAt != null ||
                  session.session.impersonatedBy
                ) {
                  throw new APIError('FORBIDDEN', {
                    message: 'Sign in through your browser to approve CLI login'
                  })
                }
                if (session.user.banned) {
                  throw new APIError('FORBIDDEN', {
                    message: 'This account cannot approve CLI login'
                  })
                }
              })
            }
          ]
        }
      },
      ...(verificationUri
        ? [
            deviceAuthorization({
              verificationUri,
              expiresIn: '5m',
              interval: '5s',
              validateClient: (clientId) => clientId === 'allmaps-cli'
            })
          ]
        : [])
    ] as const,
    session: {
      additionalFields: {
        cliExpiresAt: { type: 'date', required: false, input: false }
      }
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session, context) => {
            if (
              context?.path !== '/device/token' &&
              context?.path !== '/admin/impersonate-user'
            )
              return
            const user = await context.context.internalAdapter.findUserById(
              session.userId
            )
            if (!user || ('isAnonymous' in user && user.isAnonymous)) {
              throw new APIError('UNAUTHORIZED', {
                message: 'A registered account is required'
              })
            }
            if (context.path !== '/device/token') return
            const createdAt = session.createdAt.getTime()
            return {
              data: {
                ...session,
                expiresAt: new Date(createdAt + cliSessionIdleAge),
                cliExpiresAt: new Date(createdAt + cliSessionMaximumAge)
              }
            }
          }
        },
        update: {
          before: async (session, context) => {
            if (!session.expiresAt) return
            const cliExpiresAt = context?.context.session?.session.cliExpiresAt
            if (!cliExpiresAt) return
            return {
              data: {
                ...session,
                expiresAt: limitCliSessionExpiry(
                  session.expiresAt,
                  cliExpiresAt
                )
              }
            }
          }
        }
      }
    }
  } satisfies BetterAuthOptions
}
