import { paginationHeaders, setCacheControl } from '@allmaps/api-shared'
import { cors } from '@elysiajs/cors'
import { openapi } from '@elysiajs/openapi'

import {
  createCachePolicy,
  getLoginProviders
} from '@allmaps/api-shared/elysia'

import {
  createElysia,
  error,
  redirect,
  handleApiError,
  createBetterAuthPlugin,
  createBetterAuthRoutes as createSharedBetterAuthRoutes
} from './elysia.js'

import type { BetterAuthContext } from '@allmaps/db/auth'
import type { RestEnv } from '@allmaps/env/rest'

import { createAuthRoutes } from './routes/auth.js'
import { createManifestsRoutes } from './routes/manifests.js'
import { createCanvasesRoutes } from './routes/canvases.js'
import { createImagesRoutes } from './routes/images.js'
import { createMapsRoutes } from './routes/maps.js'
import { createListsRoutes } from './routes/lists.js'
import { createOrganizationsRoutes } from './routes/organizations.js'
import { projections } from './routes/projections.js'

import packageJson from '../package.json' with { type: 'json' }

function isEditorRegistration(request: Request) {
  // Editor registers one source as it opens, without using a session.
  return (
    request.method === 'PUT' &&
    !request.headers.has('cookie') &&
    !request.headers.has('authorization') &&
    /^\/(images|manifests)\/[0-9a-f]{16}\/?$/.test(
      new URL(request.url).pathname
    )
  )
}

const openApiTags = [
  { name: 'API' },
  { name: 'Maps' },
  { name: 'Images' },
  { name: 'Canvases' },
  { name: 'Manifests' },
  { name: 'Organizations' },
  { name: 'Lists' },
  { name: 'Projections' },
  { name: 'Authentication' }
]

export function createApp(env: RestEnv, betterAuth: BetterAuthContext) {
  const apiDocsUrl = new URL('/apis', env.PUBLIC_DOCS_BASE_URL).href
  const termsUrl = new URL(
    '/terms#hosted-allmaps-services',
    env.PUBLIC_HOMEPAGE_BASE_URL
  ).href

  const betterAuthPlugin = createBetterAuthPlugin(betterAuth)
  const restOrigin = new URL(env.PUBLIC_REST_BASE_URL).origin
  const consoleOrigin = env.PUBLIC_CONSOLE_BASE_URL
    ? new URL(env.PUBLIC_CONSOLE_BASE_URL).origin
    : undefined
  const isLocal = new URL(restOrigin).hostname === 'localhost'
  const isTrustedBrowserOrigin = (origin: string) => {
    if (origin === restOrigin || origin === consoleOrigin) {
      return true
    }
    if (!isLocal) return false
    try {
      const url = new URL(origin)
      return url.protocol === 'http:' && url.hostname === 'localhost'
    } catch {
      return false
    }
  }
  return createElysia({
    name: 'app'
  })
    .use(betterAuthPlugin)
    .decorate('error', error)
    .decorate('redirect', redirect)
    .onError(handleApiError)
    .onRequest(({ request, set, status }) => {
      const origin = request.headers.get('origin')
      const trusted = origin !== null && isTrustedBrowserOrigin(origin)
      const corsMethod =
        request.method === 'OPTIONS'
          ? request.headers.get('access-control-request-method')
          : request.method
      const latestMapsRead =
        origin === 'https://latest.allmaps.org' &&
        (corsMethod === 'GET' || corsMethod === 'HEAD') &&
        new URL(request.url).pathname === '/maps'
      if (trusted || latestMapsRead) {
        set.headers['access-control-allow-credentials'] = 'true'
      }

      // Browser mutations must come from an explicitly trusted origin. Requests
      // without an Origin remain available to server-side and CLI clients.
      if (
        !['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
        ((origin !== null && !trusted) ||
          (origin === null &&
            request.headers.get('sec-fetch-site') === 'cross-site')) &&
        !isEditorRegistration(request)
      ) {
        return status(403, { error: 'Untrusted origin' })
      }
    })
    .use(
      cors({
        origin: () => true,
        credentials: false,
        exposeHeaders: paginationHeaders
      })
    )
    .use(createCachePolicy())
    .use(
      openapi({
        provider: null,
        specPath: 'openapi.json',
        documentation: {
          servers: [{ url: env.PUBLIC_REST_BASE_URL }],
          info: {
            title: 'Allmaps API Documentation',
            description: `API documentation for the Allmaps REST API. Use of this hosted service is subject to the [Allmaps Terms & Usage](${termsUrl}).`,
            termsOfService: termsUrl,
            version: packageJson.version
          },
          components: {
            securitySchemes: {
              sessionCookie: {
                type: 'apiKey',
                in: 'cookie',
                name: 'better-auth.session_token',
                description:
                  'Better Auth session cookie. Some routes additionally require the authenticated user to be an admin.'
              }
            }
          },
          tags: openApiTags
        },
        exclude: {
          staticFile: false,
          tags: ['Lists']
        }
      })
    )
    .use(createSharedBetterAuthRoutes(betterAuth))
    .use(createAuthRoutes(env, betterAuth))
    .use(createMapsRoutes(betterAuth))
    .use(createListsRoutes(betterAuth))
    .use(createOrganizationsRoutes(env, betterAuth))
    .use(createManifestsRoutes(env, betterAuth))
    .use(createCanvasesRoutes(env, betterAuth))
    .use(createImagesRoutes(env, betterAuth))
    .use(projections)
    .get(
      '/',
      async ({ env, getOptionalSession, set }) => {
        const session = await getOptionalSession()
        setCacheControl(set, session ? 'private-no-store' : 'public-short')

        let user

        if (session && session.user) {
          user = {
            id: `${env.PUBLIC_REST_BASE_URL}/users/${session.user.id}`,
            name: session.user.name,
            email: session.user.email,
            slug: session.user.slug
          }
        }

        return {
          name: 'Allmaps REST API',
          version: packageJson.version,
          docs: apiDocsUrl,
          terms: termsUrl,
          login:
            !session && betterAuth.auth.options.socialProviders.github
              ? `${env.PUBLIC_REST_BASE_URL}/login/github`
              : undefined,
          loginProviders: !session
            ? getLoginProviders(betterAuth, env.PUBLIC_REST_BASE_URL)
            : [],
          logout: session ? `${env.PUBLIC_REST_BASE_URL}/logout` : undefined,
          user
        }
      },
      {
        detail: {
          summary: 'Allmaps REST API',
          tags: ['API']
        }
      }
    )
}
