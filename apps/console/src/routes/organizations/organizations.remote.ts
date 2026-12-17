import { command, form } from '$app/server'
import { redirectToDirectory } from '$lib/server/directory.js'

import { restFetch } from '$lib/server/rest.js'
import { routes } from '$lib/routes.js'
import { ORGANIZATION_PLANS } from '$lib/organization-plans.js'
import { z } from 'zod'

import type { Organization } from '$lib/types.js'

type OrganizationRole = 'owner' | 'member'

type CreateOrganizationInput = {
  name: string
  slug: string
}

type OrganizationMemberInput = {
  organizationId: string
  userId: string
}

type AddOrganizationMemberInput = {
  organizationId: string
  email: string
  role: OrganizationRole
}

type UpdateOrganizationMemberRoleInput = OrganizationMemberInput & {
  role: OrganizationRole
}

const organizationIdSchema = z.string()
const httpUrlSchema = z
  .string()
  .trim()
  .refine((value) => {
    if (!value) {
      return true
    }

    try {
      const url = new URL(value)
      return url.protocol === 'http:' || url.protocol === 'https:'
    } catch {
      return false
    }
  }, 'Use an absolute http(s) URL')
  .transform((value) => value || null)
const slugSchema = z
  .string()
  .trim()
  .regex(/^[a-z](?:[a-z0-9-]*[a-z0-9])?$/, 'Invalid slug')
const organizationRoleSchema = z.enum(['owner', 'member'])

const createOrganizationSchema = z.object({
  returnTo: z.string().optional(),
  name: z.string().trim().min(1),
  slug: slugSchema
}) satisfies z.ZodType<CreateOrganizationInput>

function parseLocationInput(value: string) {
  const location = value.trim()

  if (!location) {
    return null
  }

  const coordinates = location
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number)

  if (coordinates.length !== 2) {
    throw new Error('Invalid location. Use Latitude, longitude.')
  }

  const [latitude, longitude] = coordinates
  const isLatitude = (coordinate: number) =>
    Number.isFinite(coordinate) && coordinate >= -90 && coordinate <= 90
  const isLongitude = (coordinate: number) =>
    Number.isFinite(coordinate) && coordinate >= -180 && coordinate <= 180

  if (!isLatitude(latitude)) {
    throw new Error('Invalid latitude. Enter location as Latitude, longitude.')
  }

  if (!isLongitude(longitude)) {
    throw new Error('Invalid longitude. Enter location as Latitude, longitude.')
  }

  return {
    type: 'Point' as const,
    coordinates: [longitude, latitude] as [number, number]
  }
}

const updateOrganizationFormSchema = z.object({
  returnTo: z.string().optional(),
  organizationId: organizationIdSchema,
  name: z.string().trim().min(1),
  slug: slugSchema.optional(),
  logo: httpUrlSchema,
  homepage: httpUrlSchema,
  plan: z
    .union([z.enum(ORGANIZATION_PLANS), z.literal('')])
    .transform((value) => value || null)
    .optional(),
  displayCollections: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  location: z.string().transform(parseLocationInput),
  domains: z
    .string()
    .transform((value) =>
      value
        .split('\n')
        .map((domain) => domain.trim())
        .filter(Boolean)
    )
    .optional()
})

const addOrganizationMemberSchema = z.object({
  organizationId: organizationIdSchema,
  email: z.string().trim().min(1),
  role: organizationRoleSchema
}) satisfies z.ZodType<AddOrganizationMemberInput>

const organizationMemberSchema = z.object({
  organizationId: organizationIdSchema,
  userId: z.string()
}) satisfies z.ZodType<OrganizationMemberInput>

const updateOrganizationMemberRoleSchema = z.object({
  organizationId: organizationIdSchema,
  userId: z.string(),
  role: organizationRoleSchema
}) satisfies z.ZodType<UpdateOrganizationMemberRoleInput>

export const createOrganizationForm = form(
  createOrganizationSchema,
  async ({ returnTo, ...body }) => {
    await restFetch<Organization>('/organizations', {
      method: 'POST',
      json: {
        ...body,
        plan: null
      }
    })

    redirectToDirectory(returnTo, routes.organizations())
  }
)

export const updateOrganizationForm = form(
  updateOrganizationFormSchema,
  async ({ organizationId, returnTo, ...organization }) => {
    await restFetch<Organization>(`/organizations/${organizationId}`, {
      method: 'PATCH',
      json: organization
    })

    redirectToDirectory(
      returnTo,
      routes.organizations(),
      routes.domains(),
      routes.home()
    )
  }
)

export const deleteOrganization = command<
  typeof organizationIdSchema,
  Promise<void>
>(organizationIdSchema, async (organizationId) => {
  await restFetch<{ success: true }>(`/organizations/${organizationId}`, {
    method: 'DELETE'
  })
})

export const addOrganizationMember = command<
  typeof addOrganizationMemberSchema,
  Promise<void>
>(addOrganizationMemberSchema, async ({ organizationId, email, role }) => {
  await restFetch(`/organizations/${organizationId}/users`, {
    method: 'POST',
    json: { email, role }
  })
})

export const removeOrganizationMember = command<
  typeof organizationMemberSchema,
  Promise<void>
>(organizationMemberSchema, async ({ organizationId, userId }) => {
  await restFetch(`/organizations/${organizationId}/users/${userId}`, {
    method: 'DELETE'
  })
})

export const updateOrganizationMemberRole = command<
  typeof updateOrganizationMemberRoleSchema,
  Promise<void>
>(
  updateOrganizationMemberRoleSchema,
  async ({ organizationId, userId, role }) => {
    await restFetch(`/organizations/${organizationId}/users/${userId}`, {
      method: 'PATCH',
      json: { role }
    })
  }
)
