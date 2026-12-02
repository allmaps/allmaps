import {
  ResponseError,
  paginationHeaders,
  setCacheControl
} from '@allmaps/api-shared'
import { cors } from '@elysiajs/cors'
import { openapi } from '@elysiajs/openapi'

import {
  createCachePolicy,
  documentMapQueryParameters,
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

import type { ProcessingQueue } from '@allmaps/api-shared/processing'
import { createThumbnailRoutes } from './routes/thumbnails.js'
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

const allmapsAppOrigin =
  /^https:\/\/(?:(?<dev>dev)\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.allmaps\.org$/

const localhostOrigin = /^http:\/\/localhost(?::[0-9]+)?$/
const readMethods = ['GET', 'HEAD', 'OPTIONS']

function isEditorRegistration(request: Request) {
  // Editor registers one source as it opens, without using a session.
  if (request.headers.has('cookie') || request.headers.has('authorization'))
    return false
  const path = new URL(request.url).pathname
  return (
    (request.method === 'PUT' &&
      /^\/(images|manifests)\/[0-9a-f]{16}\/?$/.test(path)) ||
    (request.method === 'POST' &&
      /^\/(images|manifests)\/[0-9a-f]{16}\/resolve\/?$/.test(path))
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

const browseRoutes = new Set([
  '/users',
  '/organizations',
  '/organizations/:organizationId/images',
  '/maps'
])

export function createApp(
  env: RestEnv,
  betterAuth: BetterAuthContext,
  queue?: ProcessingQueue
) {
  const apiDocsUrl = new URL('/apis', env.PUBLIC_DOCS_BASE_URL).href
  const termsUrl = new URL(
    '/terms#hosted-allmaps-services',
    env.PUBLIC_HOMEPAGE_BASE_URL
  ).href

  const betterAuthPlugin = createBetterAuthPlugin(betterAuth)
  const restUrl = new URL(env.PUBLIC_REST_BASE_URL)
  const isDevelopment = restUrl.origin === 'https://dev.api.allmaps.org'
  const isLocal = restUrl.hostname === 'localhost'

  return createElysia({
    name: 'app'
  })
    .use(betterAuthPlugin)
    .decorate('error', error)
    .decorate('redirect', redirect)
    .onError(handleApiError)
    .onRequest(({ request, set, status }) => {
      const origin = request.headers.get('origin')
      const appOrigin = origin?.match(allmapsAppOrigin)
      if (
        origin &&
        (origin === restUrl.origin ||
          (appOrigin && (!appOrigin.groups?.dev || isDevelopment)) ||
          (isLocal && localhostOrigin.test(origin)))
      ) {
        set.headers['access-control-allow-credentials'] = 'true'
        return
      }

      const browserRequest =
        origin !== null ||
        request.headers.get('sec-fetch-site') === 'cross-site'
      if (
        browserRequest &&
        !readMethods.includes(request.method) &&
        !isEditorRegistration(request)
      ) {
        setCacheControl(set, 'private-no-store')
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
    .onTransform(({ query, request, route }) => {
      if (
        request.method === 'GET' &&
        query.cursor !== undefined &&
        !browseRoutes.has(route)
      ) {
        throw new ResponseError(
          'Cursor pagination is unavailable for this endpoint',
          400
        )
      }
    })
    .use(createCachePolicy())
    .onAfterHandle(documentMapQueryParameters)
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
              bearerAuth: {
                type: 'http',
                scheme: 'bearer',
                description:
                  'Allmaps CLI session token. Route permissions are unchanged.'
              },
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
    .use(createOrganizationsRoutes(env, betterAuth, queue))
    .use(createManifestsRoutes(env, betterAuth, queue))
    .use(createCanvasesRoutes(env, betterAuth))
    .use(createImagesRoutes(env, betterAuth, queue))
    .use(createThumbnailRoutes(queue))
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
          description:
            'Use `GET /` to get the API version, documentation and terms URLs, and available sign-in options. With an active session, the response includes the current user and a logout URL.',
          tags: ['API']
        }
      }
    )
}
