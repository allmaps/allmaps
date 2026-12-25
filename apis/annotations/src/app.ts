import {
  ResponseError,
  paginationHeaders,
  setCacheControl
} from '@allmaps/api-shared'
import { t } from 'elysia'

import { cors } from '@elysiajs/cors'
import { openapi } from '@elysiajs/openapi'

import { IIIF } from '@allmaps/iiif-parser'
import { fetchJson } from '@allmaps/stdlib'
import { generateId } from '@allmaps/id'
import {
  apiExamples,
  createCachePolicy,
  documentMapQueryParameters,
  getLoginProviders,
  mapsQuerySchema
} from '@allmaps/api-shared/elysia'

import {
  createElysia,
  error,
  redirect,
  handleApiError,
  createBetterAuthRoutes
} from './elysia.js'

import type { BetterAuthContext } from '@allmaps/db/auth'
import type { AnnotationsEnv } from '@allmaps/env/annotations'

import { createMapsRoutes } from './routes/maps.js'
import { createImagesRoutes } from './routes/images.js'
import { createCanvasesRoutes } from './routes/canvases.js'
import { createManifestsRoutes } from './routes/manifests.js'
import { createOrganizationsRoutes } from './routes/organizations.js'
import { createListsRoutes } from './routes/lists.js'

import packageJson from '../package.json' with { type: 'json' }

const mapParameterNames = new Set(
  Object.keys(mapsQuerySchema.properties).map((name) => name.toLowerCase())
)

const openApiTags = [
  { name: 'API' },
  { name: 'Maps' },
  { name: 'Images' },
  { name: 'Canvases' },
  { name: 'Manifests' },
  { name: 'Organizations' },
  { name: 'Lists' },
  { name: 'Authentication' }
]

const browseRoutes = new Set(['/maps', '/organizations/:organizationSlug'])

export function createApp(env: AnnotationsEnv, betterAuth: BetterAuthContext) {
  const apiDocsUrl = new URL('/apis', env.PUBLIC_DOCS_BASE_URL).href
  const termsUrl = new URL(
    '/terms#hosted-allmaps-services',
    env.PUBLIC_HOMEPAGE_BASE_URL
  ).href

  return createElysia({ name: 'app' })
    .decorate('error', error)
    .decorate('redirect', redirect)
    .onError(handleApiError)
    .use(cors({ origin: () => true, exposeHeaders: paginationHeaders }))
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
    .use(createBetterAuthRoutes(betterAuth))
    .onAfterHandle(documentMapQueryParameters)
    .use(
      openapi({
        provider: null,
        specPath: 'openapi.json',
        documentation: {
          servers: [{ url: env.PUBLIC_ANNOTATIONS_BASE_URL }],
          info: {
            title: 'Allmaps Annotations API Documentation',
            description: `API documentation for the Allmaps Annotations API. Use of this hosted service is subject to the [Allmaps Terms & Usage](${termsUrl}).`,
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
    .use(createMapsRoutes(env, betterAuth))
    .use(createImagesRoutes(env, betterAuth))
    .use(createCanvasesRoutes(env, betterAuth))
    .use(createManifestsRoutes(env, betterAuth))
    .use(createOrganizationsRoutes(env, betterAuth))
    .use(createListsRoutes(env, betterAuth))
    .get(
      '/',
      async ({ env, query, request, set }) => {
        if (query.url) {
          setCacheControl(set, 'public-medium')
          const iiifData = await fetchJson(query.url, {
            headers: {
              'User-Agent':
                'Allmaps Annotations API (+https://annotations.allmaps.org/)'
            }
          })
          const parsedIiif = IIIF.parse(iiifData)
          const id = await generateId(parsedIiif.uri)

          let location: string
          if (parsedIiif.type === 'image') {
            location = `${env.PUBLIC_ANNOTATIONS_BASE_URL}/images/${id}`
          } else if (parsedIiif.type === 'manifest') {
            location = `${env.PUBLIC_ANNOTATIONS_BASE_URL}/manifests/${id}`
          } else {
            set.status = 400
            return { error: `Unsupported IIIF type: ${parsedIiif.type}` }
          }

          set.status = 301
          const target = new URL(location)
          for (const [key, value] of new URL(request.url).searchParams) {
            if (mapParameterNames.has(key.toLowerCase())) {
              target.searchParams.append(key, value)
            }
          }
          set.headers['Location'] = target.href
          return
        }

        setCacheControl(set, 'public-short')
        return {
          name: 'Allmaps Annotations API',
          version: packageJson.version,
          docs: apiDocsUrl,
          terms: termsUrl,
          login: betterAuth.auth.options.socialProviders.github
            ? `${env.PUBLIC_ANNOTATIONS_BASE_URL}/login/github`
            : undefined,
          loginProviders: getLoginProviders(
            betterAuth,
            env.PUBLIC_ANNOTATIONS_BASE_URL
          ),
          logout: `${env.PUBLIC_ANNOTATIONS_BASE_URL}/logout`
        }
      },
      {
        query: t.Object({
          ...mapsQuerySchema.properties,
          url: t.Optional(
            t.String({
              description:
                'Public IIIF Manifest URL or IIIF Image Service info.json URL.',
              examples: [apiExamples.lynnManifestUrl]
            })
          )
        }),
        detail: {
          summary: 'Allmaps Annotations API',
          description:
            'Use `GET /` for the API version and documentation links. With a `url` parameter, Allmaps reads the public IIIF document and returns a `301` redirect to its annotations endpoint, preserving the map filters. URL resolution is limited to 20 requests per minute per IP address. On HTTP 429, wait for the number of seconds in the `Retry-After` header. For example, `GET /?url=https%3A%2F%2Fark.digitalcommonwealth.org%2Fark%3A%2F50959%2Fdj530101x%2Fmanifest&limit=3`.',
          tags: ['API']
        }
      }
    )
}
