import { Elysia } from 'elysia'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import {
  listOrganizations,
  queryOrganizationById
} from '@allmaps/api-shared/db'

import { createImagesRoutes } from '../src/routes/images.js'
import { createManifestsRoutes } from '../src/routes/manifests.js'
import { createOrganizationsRoutes } from '../src/routes/organizations.js'
import {
  createMembershipDb,
  createTestAuth,
  env,
  request,
  sessionForRole
} from './helpers.js'

vi.mock('@allmaps/api-shared/db', () => ({
  createImage: vi.fn(),
  createManifest: vi.fn(),
  queryImage: vi.fn(),
  queryImages: vi.fn(),
  queryRandomImagesByOrganizationIds: vi.fn(),
  queryManifests: vi.fn(),
  queryCanvases: vi.fn(),
  queryMaps: vi.fn(),
  queryImageChecksums: vi.fn(),
  normalizeOrganizationSlug: vi.fn(),
  normalizeHomepageUrl: vi.fn(),
  normalizeDomains: vi.fn(),
  normalizeOrganizationLocation: vi.fn(),
  listOrganizations: vi.fn(async () => []),
  listOrganizationsWithUsers: vi.fn(),
  listOrganizationsWithUsersByOrganizationIds: vi.fn(async () => []),
  queryOrganizationById: vi.fn(async () => ({
    id: 'organization-id',
    domains: ['iiif.example']
  })),
  queryOrganizationByIdWithUsers: vi.fn(),
  queryOrganizationIdsByUserId: vi.fn(async () => []),
  queryOrganizationMemberByUserId: vi.fn(),
  createOrganization: vi.fn(),
  updateOrganization: vi.fn(),
  deleteOrganization: vi.fn()
}))

const sendBatch = vi.fn(async () => {})

beforeEach(() => vi.clearAllMocks())

function setup(
  role: string | null,
  plan: string | null = null,
  memberRole = 'member',
  currentRole = role
) {
  const db = createMembershipDb(plan, memberRole)
  const { betterAuth, getSession } = createTestAuth(
    role === null ? null : sessionForRole(role),
    currentRole === null ? null : sessionForRole(currentRole)
  )
  const app = new Elysia()
    .decorate('db', db)
    .decorate('env', env)
    .use(createImagesRoutes(env, betterAuth, { sendBatch }))
    .use(createManifestsRoutes(env, betterAuth, { sendBatch }))
    .use(createOrganizationsRoutes(env, betterAuth, { sendBatch }))
  return { app, getSession }
}

describe.each([
  ['images', 'image'],
  ['manifests', 'manifest']
] as const)('%s import endpoint', (resource, resourceType) => {
  test.each(['collaborator', 'admin'])(
    '%s can import one resource or a batch from any institution',
    async (role) => {
      const { app } = setup(role)
      const url = 'https://other-institution.example/iiif/resource'
      const single = await app.handle(request(`/${resource}`, { url }))
      expect(single.status).toBe(202)
      expect(single.headers.get('Cache-Control')).toBe('private, no-store')
      expect(sendBatch).toHaveBeenCalledExactlyOnceWith([
        { body: { type: 'import', resourceType, url } }
      ])
      const batch = await app.handle(
        request(`/${resource}`, [{ url }, { url: `${url}/second` }])
      )
      expect(batch.status).toBe(202)
      expect(await batch.text()).toBe('')
      expect(sendBatch).toHaveBeenLastCalledWith(
        [url, url + '/second'].map((url) => ({
          body: { type: 'import', resourceType, url }
        }))
      )
    }
  )

  test.each([
    [null, 401],
    ['user', 403]
  ] as const)('%s cannot import', async (role, status) => {
    const { app } = setup(role)
    const response = await app.handle(
      request(`/${resource}`, { url: 'https://iiif.example/resource' })
    )
    expect(response.status).toBe(status)
    expect(sendBatch).not.toHaveBeenCalled()
  })

  test('owners with a qualifying plan must use organization domains', async () => {
    const { app, getSession } = setup('user', 'supporter', 'owner')
    const url = 'https://iiif.example/resource'
    const response = await app.handle(
      request(`/organizations/organization-id/${resource}`, { url })
    )
    expect(response.status).toBe(202)
    expect(sendBatch).toHaveBeenCalledExactlyOnceWith([
      { body: { type: 'import', resourceType, url, domains: ['iiif.example'] } }
    ])
    expect(getSession).toHaveBeenCalledWith(
      expect.objectContaining({ query: { disableCookieCache: true } })
    )
  })

  test.each(['admin', 'collaborator'])(
    '%s imports for any organization without membership or a plan',
    async (role) => {
      const { app } = setup(role)
      const url = 'https://another-institution.example/resource'
      expect(
        (
          await app.handle(
            request(`/organizations/organization-id/${resource}`, { url })
          )
        ).status
      ).toBe(202)
      expect(sendBatch).toHaveBeenCalledExactlyOnceWith([
        { body: { type: 'import', resourceType, url, domains: undefined } }
      ])
    }
  )

  test.each([
    ['contributor', 'owner', 202],
    ['supporter', 'owner', 202],
    ['innovator', 'owner', 202],
    [null, 'owner', 403],
    ['invalid', 'owner', 403],
    ['contributor', 'member', 403],
    ['supporter', 'member', 403],
    ['innovator', 'member', 403]
  ] as const)(
    'organization plan %s role %s imports: %i',
    async (plan, memberRole, status) => {
      const { app } = setup('user', plan, memberRole)
      expect(
        (
          await app.handle(
            request(`/organizations/organization-id/${resource}`, {
              url: 'https://iiif.example/resource'
            })
          )
        ).status
      ).toBe(status)
      expect(sendBatch).toHaveBeenCalledTimes(status === 202 ? 1 : 0)
    }
  )

  test('revoked collaborators cannot import with a cached session', async () => {
    const { app } = setup('collaborator', null, 'member', 'user')
    const body = { url: 'https://iiif.example/resource' }
    for (const path of [
      `/${resource}`,
      `/organizations/organization-id/${resource}`
    ]) {
      expect((await app.handle(request(path, body))).status).toBe(403)
    }
    expect(sendBatch).not.toHaveBeenCalled()
  })

  test('missing organizations return 404', async () => {
    vi.mocked(queryOrganizationById).mockResolvedValueOnce(undefined)
    const { app } = setup('collaborator', 'supporter')
    expect(
      (
        await app.handle(
          request(`/organizations/missing/${resource}`, {
            url: 'https://iiif.example/resource'
          })
        )
      ).status
    ).toBe(404)
    expect(sendBatch).not.toHaveBeenCalled()
  })
})

test.each([
  [50, 'public'],
  [51, 'private']
] as const)(
  'uses the signed-in limit for users without memberships requesting %i organizations',
  async (limit, cache) => {
    const { app } = setup('user')
    const response = await app.handle(
      new Request(`http://localhost/organizations?limit=${limit}`)
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toContain(cache)
    expect(listOrganizations).toHaveBeenCalledWith(
      expect.anything(),
      env.PUBLIC_REST_BASE_URL,
      expect.objectContaining({ limit, userRole: 'user' })
    )
  }
)
