import { generateId } from '@allmaps/id/sync'
import { Elysia } from 'elysia'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import {
  findMatchingSource,
  listOrganizations,
  queryOrganizationById
} from '@allmaps/api-shared/db'

import { handleApiError } from '../src/elysia.js'
import { createIiifImportRoutes } from '../src/routes/internal/iiif-imports.js'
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
  findMatchingSource: vi.fn(),
  manifestProcessingTasks: vi.fn(async (_db, urls: string[]) =>
    urls.map((url) => ({ type: 'import', resourceType: 'manifest', url }))
  ),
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
    .onError(handleApiError)
    .decorate('db', db)
    .decorate('env', { ...env, LIVE_IMPORT_SECRET: 'test-secret' })
    .use(createImagesRoutes(env, betterAuth, { sendBatch }))
    .use(createManifestsRoutes(env, betterAuth, { sendBatch }))
    .use(createIiifImportRoutes({ sendBatch }))
    .use(createOrganizationsRoutes(env, betterAuth, { sendBatch }))
  return { app, getSession }
}

describe.each([
  ['images', 'image'],
  ['manifests', 'manifest']
] as const)('%s import endpoint', (resource, resourceType) => {
  function expectedMessage(url: string, domains?: string[]) {
    return {
      contentType: 'json',
      body: {
        type: 'import',
        resourceType,
        url: resourceType === 'image' ? url + '/info.json' : url,
        domains
      }
    }
  }

  test('retired anonymous import and resolve routes cannot queue work', async () => {
    const { app } = setup(null)
    for (const [path, method] of [
      ['', 'PUT'],
      ['/resolve', 'POST']
    ]) {
      const response = await app.handle(
        request(
          `/${resource}/0000000000000000${path}`,
          { url: 'https://example.org' },
          method
        )
      )
      expect(response.status).toBe(404)
    }
    expect(sendBatch).not.toHaveBeenCalled()
  })

  test.each(['collaborator', 'admin'])(
    '%s can import one resource or a batch from any institution',
    async (role) => {
      const { app } = setup(role)
      const url = 'https://other-institution.example/iiif/resource'
      const single = await app.handle(request(`/${resource}`, { url }))
      expect(single.status).toBe(202)
      expect(single.headers.get('Cache-Control')).toBe('private, no-store')
      expect(sendBatch).toHaveBeenCalledExactlyOnceWith([expectedMessage(url)])
      const batch = await app.handle(
        request(`/${resource}`, [{ url }, { url: `${url}/second` }])
      )
      expect(batch.status).toBe(202)
      expect(await batch.text()).toBe('')
      expect(sendBatch).toHaveBeenLastCalledWith([
        expectedMessage(url),
        expectedMessage(url + '/second')
      ])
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
      expectedMessage(url, ['iiif.example'])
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
      expect(sendBatch).toHaveBeenCalledExactlyOnceWith([expectedMessage(url)])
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

test.each([
  ['https://iiif.example/a%2Fb', '?collection=a%2Fb'],
  ['https://iiif.example/iipsrv?IIIF=/a.jp2', '&token=a%2Bb']
])(
  'image service %s and info.json URLs queue the same document',
  async (base, query) => {
    const { app } = setup('admin')
    const checksum = '1234567890abcdef'
    const infoUrl = base + '/info.json' + query
    const response = await app.handle(
      request(
        '/images',
        [base + '/' + query, infoUrl].map((url) => ({ url, checksum }))
      )
    )
    expect(response.status).toBe(202)
    const message = {
      contentType: 'json',
      body: { type: 'import', resourceType: 'image', url: infoUrl, checksum }
    }
    expect(sendBatch).toHaveBeenCalledExactlyOnceWith([message, message])
  }
)

function savedEdit(uri: string, type = 'manifest') {
  const imageUri = 'https://library.example/image'
  const req = request('/internal/iiif/imports/' + generateId(imageUri), {
    uri,
    imageUri,
    type,
    checksum: '1234567890abcdef'
  })
  req.headers.set('Authorization', 'Bearer test-secret')
  return req
}

test('the saved edit route requires Live authorization', async () => {
  const { app } = setup(null)
  const req = savedEdit('https://library.example/manifest')
  req.headers.delete('authorization')
  expect((await app.handle(req)).status).toBe(401)
  expect(sendBatch).not.toHaveBeenCalled()
})

test('one oversized task rejects the entire submission', async () => {
  const { app } = setup('admin')
  const url = 'https://iiif.example/'
  const small = Array.from({ length: 101 }, () => ({ url }))
  const response = await app.handle(
    request('/manifests', [...small, { url: url + 'a'.repeat(128_000) }])
  )
  expect(response.status).toBe(413)
  expect(sendBatch).not.toHaveBeenCalled()
})

test('skips a matching Editor source and queues a changed source', async () => {
  const { app } = setup(null)
  const put = () => savedEdit('https://library.example/manifest')
  vi.mocked(findMatchingSource).mockResolvedValueOnce({
    id: '0123456789abcdef',
    uri: 'https://library.example/manifest'
  })
  expect((await app.handle(put())).status).toBe(204)
  expect(sendBatch).not.toHaveBeenCalled()
  expect((await app.handle(put())).status).toBe(202)
  expect(sendBatch).toHaveBeenCalledOnce()
})

test.each([
  '/manifests',
  '/images',
  '/organizations/organization-id/manifests',
  '/organizations/organization-id/images'
])('accepts a large authenticated batch at %s', async (path) => {
  const { app } = setup('admin')
  const batch = Array.from({ length: 301 }, (_, index) => ({
    url: 'https://iiif.example/' + index
  }))
  const response = await app.handle(request(path, batch))
  expect(response.status).toBe(202)
  expect(sendBatch).toHaveBeenCalledTimes(4)
})
