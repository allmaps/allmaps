import {
  createPagination,
  paginationQueryProperties,
  paginationDetail,
  ORGANIZATION_PLANS,
  getUserLimitRole,
  isOrganizationManager,
  normalizeOrganizationsQueryParams,
  setCacheControl
} from '@allmaps/api-shared'
import { t } from 'elysia'

import type { BetterAuthContext } from '@allmaps/db/auth'
import type { Db } from '@allmaps/db'
import type { RestEnv } from '@allmaps/env/rest'
import {
  normalizeOrganizationSlug,
  normalizeHomepageUrl,
  normalizeDomains,
  normalizeOrganizationLocation,
  listOrganizations,
  listOrganizationsWithUsers,
  listOrganizationsWithUsersByOrganizationIds,
  queryOrganizationById,
  queryOrganizationByIdWithUsers,
  queryOrganizationIdsByUserId,
  queryOrganizationMemberByUserId,
  createOrganization,
  updateOrganization,
  deleteOrganization,
  createImageFromUrl,
  createManifestFromUrl,
  queryImages,
  queryCanvases,
  queryManifests
} from '@allmaps/api-shared/db'

import { createElysia, createBetterAuthPlugin } from '../elysia.js'
import { adminDetail, organizationOwnerDetail } from '../openapi.js'

// Mutation schemas must not add defaults to omitted fields.
const OrganizationPlan = t.Union(
  ORGANIZATION_PLANS.map((plan) => t.Literal(plan))
)

const OrganizationBody = t.Object({
  name: t.String(),
  slug: t.String(),
  logo: t.Optional(t.Nullable(t.String())),
  homepage: t.Optional(t.Nullable(t.String())),
  plan: t.Optional(t.Nullable(OrganizationPlan)),
  displayCollections: t.Optional(t.Boolean()),
  location: t.Optional(
    t.Nullable(
      t.Object({
        type: t.Literal('Point'),
        coordinates: t.Tuple([t.Number(), t.Number()])
      })
    )
  ),
  domains: t.Optional(t.Array(t.String()))
})

const UpdateOrganizationBody = t.Object({
  name: t.Optional(t.String()),
  slug: t.Optional(t.String()),
  logo: t.Optional(t.Nullable(t.String())),
  homepage: t.Optional(t.Nullable(t.String())),
  plan: t.Optional(t.Nullable(OrganizationPlan)),
  displayCollections: t.Optional(t.Boolean()),
  location: t.Optional(
    t.Nullable(
      t.Object({
        type: t.Literal('Point'),
        coordinates: t.Tuple([t.Number(), t.Number()])
      })
    )
  ),
  domains: t.Optional(t.Array(t.String()))
})

const querySchema = t.Object({
  georeferenced: t.Optional(t.Boolean()),
  limit: t.Optional(t.Number())
})

const createIiifBodySchema = t.Union([
  t.Object({ url: t.String() }),
  t.Array(t.Object({ url: t.String() }))
])

type CreateIiifBody = { url: string } | { url: string }[]

const organizationMutationDetail = {
  security: [{ sessionCookie: [] }],
  description:
    'Admins and collaborators may import regardless of plan or domains. Owners need Contributor, Supporter, or Innovator and matching organization domains.',
  'x-badges': [
    { name: 'Admin, collaborator, or qualifying owner', color: '#df0' }
  ]
}

const organizationsQuerySchema = t.Object({
  id: t.Optional(t.Array(t.String())),
  limit: t.Optional(t.Number()),
  plan: t.Optional(t.Array(OrganizationPlan)),
  displayCollections: t.Optional(t.Boolean()),
  domain: t.Optional(
    t.String({ description: 'Match a configured organization domain exactly.' })
  ),
  slug: t.Optional(t.Array(t.String()))
})

async function createIiifFromBody<T>(
  body: CreateIiifBody,
  create: (url: string) => Promise<T>
) {
  if (Array.isArray(body)) {
    return Promise.all(body.map(({ url }) => create(url)))
  }

  return create(body.url)
}

async function listOrganizationsForRequest({
  session,
  db,
  env,
  request,
  set
}: {
  session: BetterAuthContext['auth']['$Infer']['Session'] | null
  db: Db
  env: RestEnv
  request: Request
  set: { headers: Record<string, string | number> }
}) {
  const queryParams = normalizeOrganizationsQueryParams(request)
  const userRole = getUserLimitRole(session?.user)
  const pagination = await createPagination(
    request,
    set,
    env.BETTER_AUTH_SECRET,
    userRole,
    'organizations:name:v1'
  )

  if (session && isOrganizationManager(session.user.role)) {
    return listOrganizationsWithUsers(db, env.PUBLIC_REST_BASE_URL, {
      ...queryParams,
      pagination,
      userRole
    })
  }

  if (session) {
    const organizationIds = await queryOrganizationIdsByUserId(
      db,
      session.user.id
    )

    if (organizationIds.length > 0) {
      return listOrganizationsWithUsersByOrganizationIds(
        db,
        env.PUBLIC_REST_BASE_URL,
        organizationIds,
        { ...queryParams, userRole, pagination }
      )
    }
  }

  return listOrganizations(db, env.PUBLIC_REST_BASE_URL, {
    ...queryParams,
    userRole,
    pagination
  })
}

function organizationsToGeojson(
  organizations: Awaited<ReturnType<typeof listOrganizationsForRequest>>
) {
  return {
    type: 'FeatureCollection' as const,
    features: organizations.map((organization) => {
      const { location, ...properties } = organization

      return {
        type: 'Feature' as const,
        properties,
        geometry: location ?? null
      }
    })
  }
}

export function createOrganizationsRoutes(
  env: RestEnv,
  betterAuth: BetterAuthContext
) {
  return createElysia({
    name: 'organizations-routes'
  })
    .use(createBetterAuthPlugin(betterAuth))
    .get(
      '/organizations',
      async ({ db, env, request, set, getCurrentSession }) =>
        listOrganizationsForRequest({
          session: await getCurrentSession(),
          db,
          env,
          request,
          set
        }),
      {
        query: t.Object({
          ...organizationsQuerySchema.properties,
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'Get all organizations',
          tags: ['Organizations']
        }
      }
    )
    .get(
      '/organizations.geojson',
      async ({ db, env, request, set, getCurrentSession }) =>
        organizationsToGeojson(
          await listOrganizationsForRequest({
            session: await getCurrentSession(),
            db,
            env,
            request,
            set
          })
        ),
      {
        query: t.Object({
          ...organizationsQuerySchema.properties,
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'Get all organizations as GeoJSON',
          tags: ['Organizations']
        }
      }
    )
    .get(
      '/organizations/:organizationId',
      async ({ db, env, params, status, getCurrentSession, set }) => {
        const session = await getCurrentSession()
        let organization

        if (session && isOrganizationManager(session.user.role)) {
          setCacheControl(set, 'private-no-store')
          organization = await queryOrganizationByIdWithUsers(
            db,
            env.PUBLIC_REST_BASE_URL,
            params.organizationId
          )
        } else if (session) {
          const member = await queryOrganizationMemberByUserId(
            db,
            params.organizationId,
            session.user.id
          )

          if (member) {
            setCacheControl(set, 'private-no-store')
            organization = await queryOrganizationByIdWithUsers(
              db,
              env.PUBLIC_REST_BASE_URL,
              params.organizationId
            )
          } else {
            setCacheControl(set, 'public-medium')
            organization = await queryOrganizationById(
              db,
              env.PUBLIC_REST_BASE_URL,
              params.organizationId
            )
          }
        } else {
          setCacheControl(set, 'public-medium')
          organization = await queryOrganizationById(
            db,
            env.PUBLIC_REST_BASE_URL,
            params.organizationId
          )
        }

        if (!organization) {
          return status(404, { error: 'Organization not found' })
        }

        return organization
      },
      {
        params: t.Object({ organizationId: t.String() }),
        detail: { summary: 'Get an organization', tags: ['Organizations'] }
      }
    )
    .get(
      '/organizations/:organizationId/permissions',
      async ({ params, set, getOrganizationAccess }) => {
        setCacheControl(set, 'private-no-store')
        const { permissions } = await getOrganizationAccess(
          params.organizationId
        )
        return permissions
      },
      {
        auth: true,
        params: t.Object({ organizationId: t.String() }),
        detail: {
          summary: 'Get current user permissions for an organization',
          tags: ['Organizations'],
          security: [{ sessionCookie: [] }]
        }
      }
    )
    .get(
      '/organizations/:organizationId/manifests',
      async ({
        request,
        env,
        db,
        params,
        query,
        set,
        getOrganizationLimitRole
      }) => {
        const userRole = await getOrganizationLimitRole({
          id: params.organizationId
        })
        const pagination = await createPagination(
          request,
          set,
          env.BETTER_AUTH_SECRET,
          userRole,
          'manifests:id:v1'
        )
        return queryManifests(
          env.PUBLIC_REST_BASE_URL,
          db,
          {
            organizationId: params.organizationId,
            georeferenced: query.georeferenced,
            limit: query.limit,
            userRole,
            pagination
          },
          { expectRows: false, singular: false }
        )
      },
      {
        query: t.Object({
          ...querySchema.properties,
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'Get IIIF Manifests for a single organization',
          tags: ['Organizations']
        }
      }
    )
    .post(
      '/organizations/:organizationId/manifests',
      async ({
        db,
        env,
        params,
        body,
        status,
        set,
        getOrganizationIiifImportAccess
      }) => {
        setCacheControl(set, 'private-no-store')

        const organization = await queryOrganizationById(
          db,
          env.PUBLIC_REST_BASE_URL,
          params.organizationId
        )

        if (!organization) {
          return status(404, { error: 'Organization not found' })
        }

        const { canImport, restrictDomains } =
          await getOrganizationIiifImportAccess({
            id: params.organizationId
          })

        if (!canImport) {
          return status(403, { error: 'Forbidden' })
        }

        return createIiifFromBody(body, (url) =>
          createManifestFromUrl(db, url, {
            allowedUrlDomains: restrictDomains
              ? organization.domains
              : undefined,
            allowedParsedUriDomains: restrictDomains
              ? organization.domains
              : undefined
          })
        )
      },
      {
        auth: true,
        params: t.Object({ organizationId: t.String() }),
        body: createIiifBodySchema,
        detail: {
          summary: 'Create a IIIF Manifest for a single organization',
          tags: ['Organizations'],
          ...organizationMutationDetail
        }
      }
    )
    .get(
      '/organizations/:organizationId/canvases',
      async ({
        request,
        env,
        db,
        params,
        query,
        set,
        getOrganizationLimitRole
      }) => {
        const userRole = await getOrganizationLimitRole({
          id: params.organizationId
        })
        const pagination = await createPagination(
          request,
          set,
          env.BETTER_AUTH_SECRET,
          userRole,
          'canvases:id:v1'
        )
        return queryCanvases(
          env.PUBLIC_REST_BASE_URL,
          db,
          {
            organizationId: params.organizationId,
            georeferenced: query.georeferenced,
            limit: query.limit,
            userRole,
            pagination
          },
          { expectRows: false, singular: false }
        )
      },
      {
        query: t.Object({
          ...querySchema.properties,
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'Get IIIF Canvases for a single organization',
          tags: ['Organizations']
        }
      }
    )
    .get(
      '/organizations/:organizationId/images',
      async ({
        request,
        env,
        db,
        params,
        query,
        set,
        getOrganizationLimitRole
      }) => {
        const userRole = await getOrganizationLimitRole({
          id: params.organizationId
        })
        const pagination = await createPagination(
          request,
          set,
          env.BETTER_AUTH_SECRET,
          userRole,
          'images:id:v1'
        )
        return queryImages(
          env.PUBLIC_REST_BASE_URL,
          db,
          {
            organizationId: params.organizationId,
            georeferenced: query.georeferenced,
            limit: query.limit,
            userRole,
            pagination
          },
          { expectRows: false, singular: false }
        )
      },
      {
        query: t.Object({
          ...querySchema.properties,
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'Get IIIF Images for a single organization',
          tags: ['Organizations']
        }
      }
    )
    .post(
      '/organizations/:organizationId/images',
      async ({
        db,
        env,
        params,
        body,
        status,
        set,
        getOrganizationIiifImportAccess
      }) => {
        setCacheControl(set, 'private-no-store')

        const organization = await queryOrganizationById(
          db,
          env.PUBLIC_REST_BASE_URL,
          params.organizationId
        )

        if (!organization) {
          return status(404, { error: 'Organization not found' })
        }

        const { canImport, restrictDomains } =
          await getOrganizationIiifImportAccess({
            id: params.organizationId
          })

        if (!canImport) {
          return status(403, { error: 'Forbidden' })
        }

        return createIiifFromBody(body, (url) =>
          createImageFromUrl(db, url, {
            allowedUrlDomains: restrictDomains
              ? organization.domains
              : undefined,
            allowedParsedUriDomains: restrictDomains
              ? organization.domains
              : undefined
          })
        )
      },
      {
        auth: true,
        params: t.Object({ organizationId: t.String() }),
        body: createIiifBodySchema,
        detail: {
          summary: 'Create a IIIF Image for a single organization',
          tags: ['Organizations'],
          ...organizationMutationDetail
        }
      }
    )
    .post(
      '/organizations',
      async ({ db, env, body, status, set }) => {
        setCacheControl(set, 'private-no-store')
        const validSlug = normalizeOrganizationSlug(body.slug)
        if (!validSlug) {
          return status(400, {
            error:
              'Invalid slug. Use lowercase letters, numbers, and hyphens, starting with a letter.'
          })
        }

        const { validDomains, invalidDomains } = normalizeDomains(body.domains)
        if (invalidDomains.length > 0) {
          return status(400, {
            error: 'Invalid domains',
            domains: invalidDomains
          })
        }

        const validHomepage =
          body.homepage === undefined || body.homepage === null
            ? body.homepage
            : normalizeHomepageUrl(body.homepage)

        if (
          body.homepage !== undefined &&
          body.homepage !== null &&
          !validHomepage
        ) {
          return status(400, {
            error: 'Invalid homepage. Use an absolute http(s) URL.'
          })
        }

        const validLocation = normalizeOrganizationLocation(body.location)
        if (body.location !== undefined && validLocation === undefined) {
          return status(400, {
            error:
              'Invalid location. Use a GeoJSON Point with [longitude, latitude] coordinates.'
          })
        }

        const organization = await createOrganization(
          db,
          env.PUBLIC_REST_BASE_URL,
          {
            ...body,
            plan: body.plan === undefined ? 'contributor' : body.plan,
            homepage: validHomepage,
            location: validLocation,
            slug: validSlug,
            domains: validDomains
          }
        )

        if (!organization) {
          return status(409, { error: 'Slug already in use' })
        }

        return organization
      },
      {
        admin: true,
        body: OrganizationBody,
        detail: {
          summary: 'Create an organization',
          tags: ['Organizations'],
          ...adminDetail
        }
      }
    )
    .patch(
      '/organizations/:organizationId',
      async ({ db, env, params, body, status, set, getOrganizationAccess }) => {
        setCacheControl(set, 'private-no-store')
        const { permissions } = await getOrganizationAccess(
          params.organizationId
        )
        if (
          !permissions.canUpdate ||
          (body.plan !== undefined && !permissions.canChangePlan) ||
          (body.domains !== undefined && !permissions.canChangeDomains) ||
          (body.slug !== undefined && !permissions.canChangeSlug) ||
          (body.displayCollections !== undefined &&
            !permissions.canChangeDisplayCollections)
        ) {
          return status(403, { error: 'Forbidden' })
        }
        const validSlug =
          body.slug === undefined
            ? undefined
            : normalizeOrganizationSlug(body.slug)

        if (body.slug !== undefined && !validSlug) {
          return status(400, {
            error:
              'Invalid slug. Use lowercase letters, numbers, and hyphens, starting with a letter.'
          })
        }

        const { validDomains, invalidDomains } = normalizeDomains(body.domains)
        if (invalidDomains.length > 0) {
          return status(400, {
            error: 'Invalid domains',
            domains: invalidDomains
          })
        }

        const validHomepage =
          body.homepage === undefined || body.homepage === null
            ? body.homepage
            : normalizeHomepageUrl(body.homepage)

        if (
          body.homepage !== undefined &&
          body.homepage !== null &&
          !validHomepage
        ) {
          return status(400, {
            error: 'Invalid homepage. Use an absolute http(s) URL.'
          })
        }

        const validLocation = normalizeOrganizationLocation(body.location)
        if (body.location !== undefined && validLocation === undefined) {
          return status(400, {
            error:
              'Invalid location. Use a GeoJSON Point with [longitude, latitude] coordinates.'
          })
        }

        const { domains, ...patch } = body
        const organization = await updateOrganization(
          db,
          env.PUBLIC_REST_BASE_URL,
          params.organizationId,
          {
            ...patch,
            ...(body.homepage !== undefined ? { homepage: validHomepage } : {}),
            ...(body.location !== undefined ? { location: validLocation } : {}),
            ...(validSlug !== undefined ? { slug: validSlug } : {})
          },
          domains !== undefined ? validDomains : undefined
        )
        if (!organization) {
          return status(404, { error: 'Organization not found' })
        }

        return organization
      },
      {
        auth: true,
        params: t.Object({ organizationId: t.String() }),
        body: UpdateOrganizationBody,
        detail: {
          summary: 'Update an organization',
          tags: ['Organizations'],
          ...organizationOwnerDetail
        }
      }
    )
    .delete(
      '/organizations/:organizationId',
      async ({ db, params, status, set }) => {
        setCacheControl(set, 'private-no-store')
        const deleted = await deleteOrganization(db, params.organizationId)

        if (!deleted) {
          return status(404, { error: 'Organization not found' })
        }

        return { success: true }
      },
      {
        admin: true,
        params: t.Object({ organizationId: t.String() }),
        detail: {
          summary: 'Delete an organization',
          tags: ['Organizations'],
          ...adminDetail
        }
      }
    )
}
