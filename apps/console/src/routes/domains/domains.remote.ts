import { command, getRequestEvent, query } from '$app/server'
import { error } from '@sveltejs/kit'
import { getConsoleAccess } from '$lib/server/access.js'
import { z } from 'zod'
import { getOrganizationId } from '$lib/organizations.js'
import { loadOrganizations } from '$lib/server/directory.js'
import { restResponse } from '$lib/server/rest.js'
import type { Organization } from '$lib/types.js'

async function requireOrganizationManager() {
  const session = await getRequestEvent().locals.getConsoleSession()
  const access = getConsoleAccess(session?.user?.role)
  if (!access.canViewDomains) error(403, 'Access denied')
  return access
}

export const domainOrganizations = query(async () => {
  await requireOrganizationManager()
  const organizations = await loadOrganizations()
  return organizations.map(({ id, name, slug, domains }) => ({
    value: getOrganizationId(id),
    label: name,
    keywords: [slug, ...domains]
  }))
})

const domain = z.string().trim().min(1)
const linkSchema = z.union([
  z.strictObject({
    domain,
    organizationId: z.string().regex(/^[0-9a-f]{16}$/)
  }),
  z.strictObject({
    domain,
    name: z.string().trim().min(1).max(255),
    slug: z
      .string()
      .trim()
      .regex(/^[a-z](?:[a-z0-9-]*[a-z0-9])?$/)
  })
])

export const linkDomain = command(linkSchema, async (input) => {
  const { isAdmin } = await requireOrganizationManager()
  const create = 'name' in input
  if (create && !isAdmin) error(403, 'Only admins can create organizations.')
  const response = await restResponse(
    create
      ? '/organizations'
      : `/organizations/${input.organizationId}/domains`,
    {
      method: 'POST',
      json: create
        ? {
            name: input.name,
            slug: input.slug,
            plan: null,
            domains: [input.domain]
          }
        : { domain: input.domain }
    }
  )
  if (response.status === 409) {
    const conflict = (await response.json()) as { error: string }
    return {
      error:
        conflict.error === 'Slug already in use'
          ? 'This slug is already in use. Choose another slug.'
          : 'This domain is already linked. Refresh the page to see its organization.'
    }
  }
  if (!response.ok) {
    if (response.status === 403 || response.status === 401)
      return { error: 'You do not have permission to link this domain.' }
    if (response.status === 400)
      return { error: 'Check the domain and organization details.' }
    if (response.status === 404)
      return {
        error: 'Organization not found. Refresh the page and try again.'
      }
    return { error: 'Could not link the domain. Please try again.' }
  }
  const { id, name } = (await response.json()) as Organization
  return { organization: { id: getOrganizationId(id), name } }
})
