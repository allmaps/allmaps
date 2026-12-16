import {
  createPagination,
  readBrowsePage,
  needsElevatedLimitRole,
  paginationQueryProperties,
  paginationDetail,
  ORGANIZATION_PLANS,
  getUserLimitRole,
  isOrganizationManager,
  ResponseError,
  normalizeOrganizationsQueryParams,
  setCacheControl
} from '@allmaps/api-shared'
import { t } from 'elysia'

import {
  apiExamples,
  directoryOrderingSchema
} from '@allmaps/api-shared/elysia'
import {
  ORGANIZATION_SORT_FIELDS,
  type OrganizationOrdering
} from '@allmaps/api-shared/ordering'

import type { BetterAuthContext } from '@allmaps/db/auth'
import type { Db } from '@allmaps/db'
import type { RestEnv } from '@allmaps/env/rest'
import {
  normalizeOrganizationSlug,
  normalizeHomepageUrl,
  normalizeDomain,
  normalizeDomains,
  normalizeOrganizationLocation,
  listOrganizations,
  listOrganizationsWithUsers,
  listOrganizationsWithUsersByOrganizationIds,
  queryOrganizationById,
  queryOrganizationByIdWithUsers,
  queryOrganizationIdsByUserId,
  queryOrganizationMemberByUserId,
  addOrganizationDomain,
  createOrganization,
  updateOrganization,
  deleteOrganization,
  queryImages,
  queryCanvases,
  queryManifests
} from '@allmaps/api-shared/db'

import { submit, type ProcessingQueue } from '../imports.js'
import { createElysia, createBetterAuthPlugin } from '../elysia.js'
import {
  adminDetail,
  importResponses,
  sessionSecurity,
  organizationOwnerDetail,
  iiifImportBodySchema,
  organizationImageImportExample,
  organizationManifestImportExample,
  directoryLimitSchema,
  resourceLimitSchema
} from '../openapi.js'

// Mutation schemas must not add defaults to omitted fields.
const organizationParams = t.Object({
  organizationId: t.String({
    description: 'Allmaps organization ID.',
    examples: [apiExamples.bnfOrganizationId]
  })
})

const organizationWriteParams = t.Object({
  organizationId: t.String({
    description: 'Allmaps organization ID.',
    examples: [apiExamples.exampleId]
  })
})

const OrganizationPlan = t.Union(
  ORGANIZATION_PLANS.map((plan) => t.Literal(plan))
)

const OrganizationBody = t.Object(
  {
    name: t.String({ description: 'Display name of the organization.' }),
    slug: t.String({
      description:
        'Unique slug using lowercase letters, numbers, and hyphens. It starts with a letter and ends with a letter or number.'
    }),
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
  },
  {
    examples: [
      {
        name: 'Example Map Library',
        slug: 'example-map-library',
        domains: ['maps.example.org'],
        location: { type: 'Point', coordinates: [4.36, 52.01] }
      }
    ]
  }
)

const UpdateOrganizationBody = t.Object(
  {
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
  },
  {
    examples: [
      {
        homepage: 'https://maps.example.org',
        domains: ['iiif.example.org', 'maps.example.org']
      }
    ]
  }
)

const querySchema = t.Object({
  georeferenced: t.Optional(
    t.Boolean({
      description:
        'Filter by the presence of current map records on the resource or its linked images. Unfinished maps also count.'
    })
  ),
  limit: resourceLimitSchema
})

const organizationImportDetail = {
  responses: importResponses,
  security: sessionSecurity,
  'x-badges': [
    { name: 'Admin, collaborator, or qualifying owner', color: '#df0' }
  ]
}

const organizationsQuerySchema = t.Object({
  id: t.Optional(t.Array(t.String())),
  limit: resourceLimitSchema,
  plan: t.Optional(
    t.Array(OrganizationPlan, {
      description:
        'Match any of these plans. Repeat the parameter to filter by multiple plans.'
    })
  ),
  displayCollections: t.Optional(t.Boolean()),
  domain: t.Optional(
    t.String({ description: 'Match a configured organization domain exactly.' })
  ),
  slug: t.Optional(t.Array(t.String()))
})

async function listOrganizationsForRequest({
  cursor,
  ordering,
  session,
  db,
  env,
  request,
  set
}: {
  cursor?: string
  ordering: OrganizationOrdering | null
  session: BetterAuthContext['auth']['$Infer']['Session'] | null
  db: Db
  env: RestEnv
  request: Request
  set: { headers: Record<string, string | number> }
}) {
  const queryParams = {
    ...normalizeOrganizationsQueryParams(request),
    ordering
  }
  const userRole = getUserLimitRole(session?.user)
  if (queryParams.limit === -1 && !isOrganizationManager(userRole)) {
    throw new ResponseError(
      'Only admins and collaborators can request all organizations.',
      403
    )
  }
  const pagination =
    cursor === undefined
      ? undefined
      : await createPagination(
          request,
          set,
          env.BETTER_AUTH_SECRET,
          userRole,
          'organizations:directory:v2',
          'public-medium'
        )

  if (session && isOrganizationManager(session.user.role)) {
    setCacheControl(set, 'private-no-store')
    return listOrganizationsWithUsers(db, env.PUBLIC_REST_BASE_URL, {
      ...queryParams,
      pagination,
      userRole
    })
  }

  const organizationIds = session
    ? await queryOrganizationIdsByUserId(db, session.user.id)
    : []

  // Member counts are visible in the ordering and in readable cursors.
  if (ordering?.sort === 'members') {
    setCacheControl(set, 'private-no-store')
    const visibleIds = new Set(organizationIds)
    if (
      !queryParams.organizationIds?.length ||
      !queryParams.organizationIds.every((id) => visibleIds.has(id))
    ) {
      throw new ResponseError(
        'Sorting by members requires access to every requested member list.',
        403
      )
    }
  }

  if (organizationIds.length > 0) {
    setCacheControl(set, 'private-no-store')
    return listOrganizationsWithUsersByOrganizationIds(
      db,
      env.PUBLIC_REST_BASE_URL,
      organizationIds,
      { ...queryParams, userRole, pagination }
    )
  }

  if (!pagination) {
    const elevated =
      userRole !== 'public' && needsElevatedLimitRole(queryParams.limit)
    setCacheControl(set, elevated ? 'private-no-store' : 'public-medium')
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
  betterAuth: BetterAuthContext,
  queue?: ProcessingQueue
) {
  return createElysia({
    name: 'organizations-routes'
  })
    .use(createBetterAuthPlugin(betterAuth))
    .get(
      '/organizations',
      async ({ db, env, request, query, set, getCurrentSession }) =>
        listOrganizationsForRequest({
          cursor: query.cursor,
          ordering: { sort: query.sort, dir: query.dir },
          session: await getCurrentSession(),
          db,
          env,
          request,
          set
        }),
      {
        query: t.Object({
          ...organizationsQuerySchema.properties,
          limit: directoryLimitSchema,
          ...directoryOrderingSchema(ORGANIZATION_SORT_FIELDS),
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'List organizations',
          description:
            'List organizations in name order by default. Sort by `domains` or `members` for counts. Member sorting requires access to the member lists. Non-managers must filter by their organization IDs. Filter by ID, slug, plan, exact configured domain, or collection visibility. Repeat `plan` to match several plans. For example, `GET /organizations?plan=supporter&plan=innovator&limit=10`.',
          tags: ['Organizations']
        }
      }
    )
    .get(
      '/organizations.geojson',
      async ({ db, env, request, set, getCurrentSession }) =>
        organizationsToGeojson(
          await listOrganizationsForRequest({
            ordering: null,
            session: await getCurrentSession(),
            db,
            env,
            request,
            set
          })
        ),
      {
        query: organizationsQuerySchema,
        detail: {
          summary: 'List organizations as GeoJSON',
          description:
            'Return the same organization search as GeoJSON. Each organization is a feature with its configured location as a `Point`, or `null` when no location is set. For example, `GET /organizations.geojson?plan=supporter&limit=10`.',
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
        params: organizationParams,
        detail: {
          summary: 'Get an organization',
          description:
            'Retrieve an organization’s profile, configured IIIF domains, and links to its indexed resources. The response also includes members for organization members, Allmaps collaborators, and admins.',
          tags: ['Organizations']
        }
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
        params: organizationParams,
        detail: {
          summary: 'Get current user permissions for an organization',
          description:
            'Return permission flags for the signed-in user, such as whether they can update the organization, manage members, or change its plan.',
          tags: ['Organizations'],
          security: [{ sessionCookie: [] }]
        }
      }
    )
    .get(
      '/organizations/:organizationId/manifests',
      async ({ env, db, params, query, set, getOrganizationLimitRole }) => {
        const userRole = needsElevatedLimitRole(query.limit)
          ? await getOrganizationLimitRole({
              id: params.organizationId
            })
          : 'public'
        setCacheControl(
          set,
          userRole === 'public' ? 'public-short' : 'private-no-store'
        )

        return queryManifests(
          env.PUBLIC_REST_BASE_URL,
          db,
          {
            organizationId: params.organizationId,
            georeferenced: query.georeferenced,
            limit: query.limit,
            userRole
          },
          { expectRows: false, singular: false }
        )
      },
      {
        params: organizationParams,
        query: querySchema,
        detail: {
          summary: 'Get IIIF Manifests for a single organization',
          description:
            'List indexed manifests associated with the organization’s configured domains. Use `georeferenced=true` to select manifests with a current map record somewhere in the manifest. For example, `GET /organizations/669272abb8d042cf/manifests?georeferenced=true&limit=10`.',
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

        return submit(db, queue, 'manifest', body, {
          domains: restrictDomains ? organization.domains : undefined
        })
      },
      {
        auth: true,
        params: organizationWriteParams,
        body: iiifImportBodySchema(
          organizationManifestImportExample,
          { url: 'https://maps.example.org/iiif/atlas-2/manifest' },
          'IIIF Presentation Manifest URL.'
        ),
        detail: {
          ...organizationImportDetail,
          summary: 'Import IIIF manifests for an organization',
          description:
            'Import one or more IIIF Presentation Manifests using an organization’s import permissions. A single object or array returns HTTP 202 after the queue accepts it. Allmaps admins and collaborators can import directly. Owners need a Contributor, Supporter, or Innovator plan, and both the submitted URL and the declared manifest URI must match configured domains.',
          tags: ['Organizations']
        }
      }
    )
    .get(
      '/organizations/:organizationId/canvases',
      async ({ env, db, params, query, set, getOrganizationLimitRole }) => {
        const userRole = needsElevatedLimitRole(query.limit)
          ? await getOrganizationLimitRole({
              id: params.organizationId
            })
          : 'public'
        setCacheControl(
          set,
          userRole === 'public' ? 'public-short' : 'private-no-store'
        )

        return queryCanvases(
          env.PUBLIC_REST_BASE_URL,
          db,
          {
            organizationId: params.organizationId,
            georeferenced: query.georeferenced,
            limit: query.limit,
            userRole
          },
          { expectRows: false, singular: false }
        )
      },
      {
        params: organizationParams,
        query: querySchema,
        detail: {
          summary: 'Get IIIF Canvases for a single organization',
          description:
            'List indexed canvases with at least one image associated with the organization. Use `georeferenced=true` to select canvases with a current map record on a linked image. For example, `GET /organizations/669272abb8d042cf/canvases?georeferenced=true&limit=10`.',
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
        const { userRole, pagination } = await readBrowsePage(
          request,
          set,
          env.BETTER_AUTH_SECRET,
          {
            cursor: query.cursor,
            limit: query.limit,
            getRole: (current) =>
              getOrganizationLimitRole({ id: params.organizationId }, current),
            order: query.georeferenced === false ? 'images:id:v1' : undefined
          }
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
        params: organizationParams,
        query: t.Object({
          ...querySchema.properties,
          ...paginationQueryProperties
        }),
        detail: {
          ...paginationDetail,
          summary: 'Get IIIF Images for a single organization',
          description:
            'List indexed images associated with the organization’s configured domains. Use `georeferenced=false` to find images without a current map record. Cursor browsing requires this filter. For example, `GET /organizations/669272abb8d042cf/images?georeferenced=false&limit=10`.',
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

        return submit(db, queue, 'image', body, {
          domains: restrictDomains ? organization.domains : undefined
        })
      },
      {
        auth: true,
        params: organizationWriteParams,
        body: iiifImportBodySchema(
          organizationImageImportExample,
          { url: 'https://maps.example.org/iiif/3/atlas-sheet-008/info.json' },
          'IIIF Image Service base URL or its info.json URL.'
        ),
        detail: {
          ...organizationImportDetail,
          summary: 'Import IIIF Image Services for an organization',
          description:
            'Import one or more IIIF Image Services using an organization’s import permissions. A single object or array returns HTTP 202 after the queue accepts it. Allmaps admins and collaborators can import directly. Owners need a Contributor, Supporter, or Innovator plan, and both the submitted URL and the declared service URI must match configured domains.',
          tags: ['Organizations']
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
          ...adminDetail,
          summary: 'Create an organization',
          description:
            'Create an organization with a name and a unique slug. Optionally configure its homepage, IIIF domains, and location as a GeoJSON `Point` in longitude–latitude order. Allmaps admins only.',
          tags: ['Organizations']
        }
      }
    )
    .post(
      '/organizations/:organizationId/domains',
      async ({ db, env, params, body, set, status }) => {
        setCacheControl(set, 'private-no-store')
        const domain = normalizeDomain(body.domain)
        if (!domain) return status(400, { error: 'Invalid domain' })
        const organization = await addOrganizationDomain(
          db,
          env.PUBLIC_REST_BASE_URL,
          params.organizationId,
          domain
        )
        if (!organization)
          return status(404, { error: 'Organization not found' })
        return organization
      },
      {
        organizationManager: true,
        params: organizationWriteParams,
        body: t.Object({
          domain: t.String({ examples: ['maps.example.org'] })
        }),
        detail: {
          summary: 'Link a domain to an organization',
          description:
            'Admins and collaborators can add one domain without replacing existing domains. Returns the updated organization, or 409 if the domain is already linked.',
          security: sessionSecurity,
          tags: ['Organizations']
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
        params: organizationWriteParams,
        body: UpdateOrganizationBody,
        detail: {
          ...organizationOwnerDetail,
          summary: 'Update an organization',
          description:
            'Update the supplied organization fields. Supplying `domains` replaces the configured domain list. Owners can edit profile fields. Allmaps admins and collaborators can also change the slug, domains, and collection visibility. Plan changes require an Allmaps admin.',
          tags: ['Organizations']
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
        params: organizationWriteParams,
        detail: {
          ...adminDetail,
          summary: 'Delete an organization',
          description:
            'Delete the organization record, its memberships, and its configured domain associations. Allmaps admins only. A successful response contains `{ "success": true }`.',
          tags: ['Organizations']
        }
      }
    )
}
