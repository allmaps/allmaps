import { beforeEach, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import { organizationSlug } from '../src/lib/domains.js'
import {
  domainOrganizations,
  linkDomain
} from '../src/routes/domains/domains.remote.js'

const { fetch, session } = vi.hoisted(() => ({
  fetch: vi.fn(),
  session: vi.fn()
}))
vi.mock('$app/server', () => ({
  command:
    (schema: z.ZodType, fn: (input: unknown) => unknown) => (input: unknown) =>
      fn(schema.parse(input)),
  query: (fn: unknown) => fn,
  getRequestEvent: () => ({
    fetch,
    request: new Request('https://console.example'),
    locals: { getConsoleSession: session }
  })
}))
vi.mock('../src/lib/server/console-env.js', () => ({
  consoleEnv: { PUBLIC_REST_BASE_URL: 'https://api.example' }
}))

const organizationId = '0123456789abcdef'
const path = 'https://api.example/organizations'
const domain = 'maps.example'
const organization = {
  id: path + '/' + organizationId,
  name: 'City Library',
  slug: 'city-library',
  domains: ['library.example']
}
const create = { name: organization.name, slug: organization.slug, domain }
beforeEach(() => {
  fetch.mockReset()
  session.mockResolvedValue({ user: { role: 'admin' } })
})

it.each(['admin', 'collaborator'])(
  'only sends searchable organization fields to the %s picker',
  async (role) => {
    session.mockResolvedValue({ user: { role } })
    fetch.mockResolvedValueOnce(
      Response.json([
        { ...organization, users: [{ email: 'private@example.org' }] }
      ])
    )
    await expect(domainOrganizations()).resolves.toEqual([
      {
        value: organizationId,
        label: 'City Library',
        keywords: ['city-library', 'library.example']
      }
    ])
    expect(fetch.mock.calls[0][0]).toBe(path + '?limit=-1')
  }
)

it('allows collaborators to link, but only admins to create', async () => {
  session.mockResolvedValue({ user: { role: 'collaborator' } })
  await expect(linkDomain(create)).rejects.toMatchObject({ status: 403 })
  expect(fetch).not.toHaveBeenCalled()
  fetch.mockResolvedValueOnce(Response.json(organization))
  await expect(linkDomain({ domain, organizationId })).resolves.toEqual({
    organization: { id: organizationId, name: organization.name }
  })
  expect(fetch).toHaveBeenCalledWith(
    path + '/' + organizationId + '/domains',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ domain })
    })
  )
})

it('creates an organization and links its domain in one request', async () => {
  fetch.mockResolvedValueOnce(Response.json(organization))
  await linkDomain(create)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][0]).toBe(path)
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    name: organization.name,
    slug: organization.slug,
    plan: null,
    domains: [domain]
  })
})

it('blocks non-managers before fetching organization details or linking', async () => {
  session.mockResolvedValue({ user: { role: 'user' } })
  await expect(domainOrganizations()).rejects.toMatchObject({ status: 403 })
  await expect(linkDomain({ domain, organizationId })).rejects.toMatchObject({
    status: 403
  })
  expect(fetch).not.toHaveBeenCalled()
})

it('distinguishes conflicting slugs from linked domains', async () => {
  fetch
    .mockResolvedValueOnce(
      Response.json({ error: 'Slug already in use' }, { status: 409 })
    )
    .mockResolvedValueOnce(
      Response.json(
        { error: 'Domain already linked to an organization' },
        { status: 409 }
      )
    )
  expect((await linkDomain(create)).error).toMatch(/slug/)
  expect((await linkDomain(create)).error).toMatch(/domain/)
})

it('suggests editable slugs for names with accents, punctuation, and numbers', () => {
  expect(organizationSlug(' Bibliothèque & Musée! ')).toBe('bibliotheque-musee')
  expect(organizationSlug('4TU.ResearchData')).toBe('org-4tu-researchdata')
  expect(organizationSlug('')).toBe('')
})
