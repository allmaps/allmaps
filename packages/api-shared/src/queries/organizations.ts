import { eq, sql } from 'drizzle-orm'

import { generateRandomId } from '@allmaps/id/sync'

import * as authSchema from '@allmaps/db/schema/auth'
import * as organizationsSchema from '@allmaps/db/schema/organizations'
import {
  queryAllOrganizationUsers,
  queryOrganizationUsersByOrganizationIds,
  queryOrganizationMembersById
} from './auth.js'

import { ResponseError } from '../shared/errors.js'
import { clampLimit, directoryLimit } from '../shared/limits.js'
import { normalizeDomain } from '../shared/urls.js'

import { DIRECTORY_ORDER, type OrganizationOrdering } from '../ordering.js'
import { ORGANIZATION_PLANS } from '../shared/tiers.js'
import { paginationWhere } from '../shared/pagination.js'
import type { Pagination } from '../shared/pagination.js'

import type { Db, DbOrTx } from '@allmaps/db'
import type { SQL } from 'drizzle-orm'
import type { UserRole } from '../shared/limits.js'
import type { OrganizationPlan, OrganizationsQueryParams } from '../types.js'
import type { OrganizationLocation } from '@allmaps/db/schema/auth'

type DbOrganization = {
  id: string
  name: string
  slug: string
  logo: string | null
  homepage: string | null
  plan: string | null
  displayCollections: boolean
  location: OrganizationLocation | null
  createdAt: Date
  updatedAt?: Date
  urls: {
    url: string
    type: 'domain'
  }[]
}

type ListOrganizationsOptions = Partial<OrganizationsQueryParams> & {
  // The GeoJSON export opts out of directory ordering.
  ordering?: OrganizationOrdering | null
  pagination?: Pagination
  userRole?: UserRole
}

export function normalizeOrganizationSlug(value: string): string | undefined {
  const slug = value.trim()

  if (!slug) {
    return
  }

  return /^[a-z](?:[a-z0-9-]*[a-z0-9])?$/.test(slug) ? slug : undefined
}

export function normalizeHomepageUrl(value: string): string | undefined {
  const homepage = value.trim()

  if (!homepage) {
    return
  }

  try {
    const url = new URL(homepage)

    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return url.toString()
    }
  } catch {
    return
  }
}

export function normalizeDomains(domains: string[] | undefined) {
  if (domains === undefined) {
    return {
      validDomains: undefined as string[] | undefined,
      invalidDomains: []
    }
  }

  const valid = new Set<string>()
  const invalid: string[] = []

  for (const domain of domains) {
    const normalized = normalizeDomain(domain)
    if (normalized) {
      valid.add(normalized)
    } else {
      invalid.push(domain)
    }
  }

  return { validDomains: [...valid], invalidDomains: invalid }
}

export function normalizeOrganizationLocation(
  location: unknown
): OrganizationLocation | null | undefined {
  if (location === undefined) {
    return
  }

  if (location === null) {
    return null
  }

  if (
    typeof location !== 'object' ||
    !location ||
    !('type' in location) ||
    !('coordinates' in location)
  ) {
    return
  }

  const { type, coordinates } = location

  if (
    type !== 'Point' ||
    !Array.isArray(coordinates) ||
    coordinates.length !== 2
  ) {
    return
  }

  const [longitude, latitude] = coordinates

  if (
    typeof longitude !== 'number' ||
    typeof latitude !== 'number' ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(latitude) ||
    longitude < -180 ||
    longitude > 180 ||
    latitude < -90 ||
    latitude > 90
  ) {
    return
  }

  return {
    type: 'Point',
    coordinates: [longitude, latitude]
  }
}

export function organizationLocationGeographySql(
  location: SQL = sql`${authSchema.organizations.location}`
) {
  return sql`
    CASE
      WHEN ${location} IS NULL THEN NULL
      ELSE ST_SetSRID(
        ST_MakePoint(
          ((${location}->'coordinates'->>0))::double precision,
          ((${location}->'coordinates'->>1))::double precision
        ),
        4326
      )::geography
    END
  `
}

export function fromDbOrganization(
  restBaseUrl: string,
  dbOrganization: DbOrganization
) {
  const id = `${restBaseUrl}/organizations/${dbOrganization.id}`

  return {
    id,
    name: dbOrganization.name,
    slug: dbOrganization.slug,
    logo: dbOrganization.logo,
    homepage: dbOrganization.homepage,
    plan: dbOrganization.plan,
    displayCollections: dbOrganization.displayCollections,
    location: dbOrganization.location,
    createdAt: dbOrganization.createdAt,
    domains: dbOrganization.urls
      .filter(({ type }) => type === 'domain')
      .map(({ url }) => url),
    images: `${id}/images`,
    canvases: `${id}/canvases`,
    manifests: `${id}/manifests`
  }
}

export function fromDbOrganizationWithUsers(
  restBaseUrl: string,
  dbOrganization: DbOrganization,
  users: {
    role: string
    createdAt: Date
    user: {
      id: string
      name: string
      email: string
    }
  }[]
) {
  return {
    ...fromDbOrganization(restBaseUrl, dbOrganization),
    users
  }
}

function organizationOrderKey(
  organizations: typeof authSchema.organizations,
  sort: OrganizationOrdering['sort'] = DIRECTORY_ORDER.sort
) {
  if (sort === 'createdAt') return organizations.createdAt
  if (sort === 'domains')
    return sql<number>`(
      select count(*)::int from ${organizationsSchema.organizationUrls}
      where ${organizationsSchema.organizationUrls.organizationId} = ${organizations.id}
        and ${organizationsSchema.organizationUrls.type} = 'domain'
    )`
  if (sort === 'members')
    return sql<number>`(
      select count(*)::int from ${authSchema.members}
      where ${authSchema.members.organizationId} = ${organizations.id}
    )`
  if (sort !== 'plan') return sql<string>`lower(${organizations[sort]})`
  // Match the tier order with unassigned plans below Contributor.
  return sql<number>`coalesce(array_position(array[${sql.join(
    ORGANIZATION_PLANS.map((plan) => sql`${plan}`),
    sql`, `
  )}]::text[], ${organizations.plan}), 0)`
}

function getOrganizationsWhere(options: ListOrganizationsOptions) {
  return {
    RAW: options.pagination?.cursor
      ? (organizations: typeof authSchema.organizations) =>
          paginationWhere(
            options.pagination!,
            [
              organizationOrderKey(organizations, options.ordering?.sort),
              organizations.id
            ],
            options.ordering?.dir ?? DIRECTORY_ORDER.dir
          )!
      : undefined,
    id:
      options.organizationIds && options.organizationIds.length > 0
        ? { in: options.organizationIds }
        : undefined,
    slug:
      options.organizationSlugs && options.organizationSlugs.length > 0
        ? { in: options.organizationSlugs }
        : undefined,
    plan:
      options.plans && options.plans.length > 0
        ? { in: options.plans }
        : undefined,
    displayCollections: options.displayCollections,
    urls: options.domain
      ? { url: options.domain, type: 'domain' as const }
      : undefined
  }
}

export async function queryOrganizationUrls(
  db: DbOrTx,
  organizationId: string
) {
  return db
    .select()
    .from(organizationsSchema.organizationUrls)
    .where(
      eq(organizationsSchema.organizationUrls.organizationId, organizationId)
    )
}

async function insertOrganizationDomains(
  tx: DbOrTx,
  organizationId: string,
  domains: string[]
) {
  if (!domains.length) return []
  const urls = await tx
    .insert(organizationsSchema.organizationUrls)
    .values(
      domains.map((url) => ({ organizationId, url, type: 'domain' as const }))
    )
    .onConflictDoNothing()
    .returning()
  if (urls.length !== domains.length) {
    throw new ResponseError('Domain already linked to an organization', 409)
  }
  return urls
}

export async function addOrganizationDomain(
  db: Db,
  restBaseUrl: string,
  organizationId: string,
  domain: string
) {
  return db.transaction(async (tx) => {
    const [organization] = await tx
      .select()
      .from(authSchema.organizations)
      .where(eq(authSchema.organizations.id, organizationId))
      .for('key share')
    if (!organization) return
    await insertOrganizationDomains(tx, organizationId, [domain])
    const urls = await queryOrganizationUrls(tx, organizationId)
    return fromDbOrganization(restBaseUrl, { ...organization, urls })
  })
}

export async function replaceOrganizationUrls(
  db: DbOrTx,
  organizationId: string,
  domains: string[] = []
) {
  await db.transaction(async (tx) => {
    await tx
      .delete(organizationsSchema.organizationUrls)
      .where(
        eq(organizationsSchema.organizationUrls.organizationId, organizationId)
      )

    await insertOrganizationDomains(tx, organizationId, domains)
  })
}

async function queryOrganizationPage(
  db: Db,
  options: ListOrganizationsOptions
) {
  const rows = await db.query.organizations.findMany({
    with: { urls: true },
    where: getOrganizationsWhere(options),
    // Select the same key used for ordering and seeking. PostgreSQL handles
    // case folding, counts, plan ranks and full timestamp precision.
    extras: options.pagination
      ? {
          cursorKey: (organizations) =>
            sql<string>`(${organizationOrderKey(organizations, options.ordering?.sort)})::text`.as(
              'cursorKey'
            )
        }
      : undefined,
    orderBy: (organizations, operators) => {
      if (options.ordering === null) return operators.asc(organizations.name)
      const order = operators[options.ordering?.dir ?? DIRECTORY_ORDER.dir]
      return [
        order(organizationOrderKey(organizations, options.ordering?.sort)),
        order(organizations.id)
      ]
    },
    limit:
      options.pagination?.fetchLimit ??
      (options.ordering === null
        ? clampLimit(options.limit, options.userRole)
        : directoryLimit(options.limit, options.userRole))
  })
  if (!options.pagination) return rows
  return options.pagination.finish(rows, (row) => {
    if (!('cursorKey' in row) || typeof row.cursorKey !== 'string')
      throw new Error('Missing organization pagination key')
    const sort = options.ordering?.sort
    const numeric = sort === 'plan' || sort === 'domains' || sort === 'members'
    return [numeric ? Number(row.cursorKey) : row.cursorKey, row.id]
  })
}

export async function listOrganizations(
  db: Db,
  restBaseUrl: string,
  options: ListOrganizationsOptions = {}
) {
  const rows = await queryOrganizationPage(db, options)
  return rows.map((row) => fromDbOrganization(restBaseUrl, row))
}

export async function listOrganizationsWithUsers(
  db: Db,
  restBaseUrl: string,
  options: ListOrganizationsOptions = {}
) {
  const page = queryOrganizationPage(db, options)
  const [rows, usersByOrganizationId] = await Promise.all([
    page,
    options.pagination
      ? page.then((rows) =>
          queryOrganizationUsersByOrganizationIds(
            db,
            restBaseUrl,
            rows.map((row) => row.id)
          )
        )
      : queryAllOrganizationUsers(db, restBaseUrl)
  ])
  return rows.map((row) =>
    fromDbOrganizationWithUsers(
      restBaseUrl,
      row,
      usersByOrganizationId[row.id] ?? []
    )
  )
}

export async function listOrganizationsWithUsersByOrganizationIds(
  db: Db,
  restBaseUrl: string,
  organizationIds: string[],
  options: ListOrganizationsOptions = {}
) {
  const organizationIdSet = new Set(organizationIds)
  const page = queryOrganizationPage(db, options)
  const memberIds = options.pagination
    ? (await page)
        .filter((row) => organizationIdSet.has(row.id))
        .map((row) => row.id)
    : organizationIds
  const [rows, usersByOrganizationId] = await Promise.all([
    page,
    queryOrganizationUsersByOrganizationIds(db, restBaseUrl, memberIds)
  ])
  return rows.map((row) => {
    const organization = fromDbOrganization(restBaseUrl, row)
    return organizationIdSet.has(row.id)
      ? { ...organization, users: usersByOrganizationId[row.id] ?? [] }
      : organization
  })
}

export async function queryOrganizationById(
  db: Db,
  restBaseUrl: string,
  organizationId: string
) {
  const organization = await db.query.organizations.findFirst({
    with: {
      urls: true
    },
    where: {
      id: {
        eq: organizationId
      }
    }
  })

  if (!organization) {
    return
  }

  return fromDbOrganization(restBaseUrl, organization)
}

export async function queryOrganizationByIdWithUsers(
  db: Db,
  restBaseUrl: string,
  organizationId: string
) {
  const [organization, users] = await Promise.all([
    queryOrganizationById(db, restBaseUrl, organizationId),
    queryOrganizationMembersById(db, restBaseUrl, organizationId)
  ])

  if (!organization) {
    return
  }

  return {
    ...organization,
    users
  }
}

export async function queryOrganizationBySlug(
  db: Db,
  restBaseUrl: string,
  organizationSlug: string
) {
  const organization = await db.query.organizations.findFirst({
    with: {
      urls: true
    },
    where: {
      slug: {
        eq: organizationSlug
      }
    }
  })

  if (!organization) {
    return
  }

  return fromDbOrganization(restBaseUrl, organization)
}

function validateOrganizationName(name: string) {
  // PostgreSQL char_length counts Unicode code points.
  if ([...name].length > authSchema.MAX_ORGANIZATION_NAME_LENGTH) {
    throw new ResponseError(
      `Organization names must be at most ${authSchema.MAX_ORGANIZATION_NAME_LENGTH} characters`,
      400
    )
  }
}

export async function createOrganization(
  db: Db,
  restBaseUrl: string,
  data: {
    name: string
    slug: string
    logo?: string | null
    homepage?: string | null
    plan?: OrganizationPlan | null
    displayCollections?: boolean
    location?: OrganizationLocation | null
    domains?: string[]
  }
) {
  validateOrganizationName(data.name)
  return db.transaction(async (tx) => {
    const id = generateRandomId()
    const [organization] = await tx
      .insert(authSchema.organizations)
      .values({
        id,
        name: data.name,
        slug: data.slug,
        logo: data.logo ?? null,
        homepage: data.homepage ?? null,
        plan: data.plan ?? null,
        displayCollections: data.displayCollections ?? false,
        location: data.location ?? null,
        createdAt: new Date()
      })
      .onConflictDoNothing({ target: authSchema.organizations.slug })
      .returning()
    if (!organization) return null
    const urls = await insertOrganizationDomains(tx, id, data.domains ?? [])
    return fromDbOrganization(restBaseUrl, { ...organization, urls })
  })
}

export async function updateOrganization(
  db: Db,
  restBaseUrl: string,
  organizationId: string,
  patch: Partial<{
    name: string
    slug: string
    logo: string | null
    homepage: string | null
    plan: OrganizationPlan | null
    displayCollections: boolean
    location: OrganizationLocation | null
  }>,
  domains?: string[]
) {
  if (patch.name !== undefined) validateOrganizationName(patch.name)
  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(authSchema.organizations)
      .where(eq(authSchema.organizations.id, organizationId))

    if (!existing) {
      return
    }

    let organization = existing
    if (Object.values(patch).some((value) => value !== undefined)) {
      const [updatedOrganization] = await tx
        .update(authSchema.organizations)
        .set(patch)
        .where(eq(authSchema.organizations.id, organizationId))
        .returning()
      organization = updatedOrganization
    }

    if (domains !== undefined) {
      await replaceOrganizationUrls(tx, organizationId, domains)
    }

    const urls = await queryOrganizationUrls(tx, organizationId)
    return fromDbOrganization(restBaseUrl, { ...organization, urls })
  })
}

export async function deleteOrganization(db: Db, organizationId: string) {
  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: authSchema.organizations.id })
      .from(authSchema.organizations)
      .where(eq(authSchema.organizations.id, organizationId))

    if (!existing) {
      return false
    }

    await tx
      .delete(authSchema.organizations)
      .where(eq(authSchema.organizations.id, organizationId))

    return true
  })
}
