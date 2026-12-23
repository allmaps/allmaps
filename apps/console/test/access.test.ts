import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handle } from '../src/hooks.server.js'
import { load as loadLayout } from '../src/routes/+layout.server.js'
import { load as loadImport } from '../src/routes/import/+page.server.js'
import { load as loadProfile } from '../src/routes/profile/+page.server.js'
import { load as loadUser } from '../src/routes/users/[userId]/+page.server.js'
import { restFetch } from '../src/lib/server/rest.js'

vi.mock('../src/lib/server/rest.js', () => ({ restFetch: vi.fn() }))
vi.mock('../src/lib/server/console-env.js', () => ({
  consoleEnv: { PUBLIC_REST_BASE_URL: 'https://api.example' }
}))

const userId = '1234567890abcdef'
const fetch = vi.mocked(restFetch)
beforeEach(() => {
  fetch.mockReset()
  fetch.mockResolvedValue({
    id: userId,
    organizations: [{ organization: { id: 'one', name: 'First' } }]
  })
})

function event(role: string | null, path = '/') {
  const url = new URL(path, 'https://console.example')
  const locals = {
    getConsoleSession: async () =>
      role ? { user: { id: userId, role } } : null
  }
  return {
    url,
    locals,
    parent: () =>
      loadLayout({
        url,
        locals,
        route: { id: url.pathname }
      } as unknown as Parameters<typeof loadLayout>[0]),
    setHeaders: vi.fn()
  } as unknown as Parameters<typeof loadProfile>[0] &
    Parameters<typeof loadUser>[0] &
    Parameters<typeof loadImport>[0]
}

it.each(['admin', 'collaborator'])(
  'grants %s directory access and limits account management to admins',
  async (role) => {
    await expect(event(role).parent()).resolves.toMatchObject({
      isAdmin: role === 'admin',
      canListUsers: true,
      canViewDomains: true,
      canViewAllOrganizations: true,
      canListOrganizations: true,
      canViewOrganizations: true,
      canViewGlobalStatistics: true,
      canImportFromAnyDomain: true
    })
    expect(fetch).not.toHaveBeenCalled()
  }
)

describe('general import page', () => {
  it.each(['admin', 'collaborator'])(
    'allows %s without loading statistics',
    async (role) => {
      const request = event(role, '/import')
      await loadImport(request)
      expect(request.setHeaders).toHaveBeenCalledWith({
        'cache-control': 'private, no-store'
      })
      expect(fetch).not.toHaveBeenCalled()
    }
  )

  it.each(['user', null])('redirects %s to the homepage', async (role) => {
    await expect(loadImport(event(role, '/import'))).rejects.toMatchObject({
      status: 303,
      location: '/'
    })
  })
})

it.each(['user', null])('limits %s access to memberships', async (role) => {
  await expect(event(role).parent()).resolves.toMatchObject({
    isAdmin: false,
    canListUsers: false,
    canViewDomains: false,
    canViewAllOrganizations: false,
    canListOrganizations: false,
    canViewOrganizations: role === 'user',
    canViewGlobalStatistics: false,
    canImportFromAnyDomain: false
  })
})

it('sends a single member directly to their organization and keeps detail access', async () => {
  fetch.mockResolvedValueOnce({
    id: userId,
    organizations: [
      { organization: { id: 'https://api.example/organizations/one' } }
    ]
  })
  await expect(event('user', '/organizations').parent()).rejects.toMatchObject({
    status: 303,
    location: '/organizations/one'
  })
  await expect(
    event('user', '/organizations/one').parent()
  ).resolves.toMatchObject({
    canListOrganizations: false,
    canViewOrganizations: true
  })
})

it('keeps the directory for users with multiple memberships', async () => {
  fetch.mockResolvedValueOnce({
    id: userId,
    organizations: [
      { organization: { id: 'one' } },
      { organization: { id: 'two' } }
    ]
  })
  await expect(event('user', '/organizations').parent()).resolves.toMatchObject(
    {
      canListOrganizations: true,
      canViewOrganizations: true,
      canViewAllOrganizations: false
    }
  )
})

it('redirects nonmembers away from the organization directory', async () => {
  fetch.mockResolvedValueOnce({ id: userId, organizations: [] })
  await expect(event('user', '/organizations').parent()).rejects.toMatchObject({
    status: 303,
    location: '/'
  })
})

it('denies collaborators direct access to other accounts', async () => {
  const page = event('collaborator', '/users/0123456789abcdef')
  await expect(
    loadUser({ ...page, params: { userId: '0123456789abcdef' } })
  ).rejects.toMatchObject({ status: 403 })
  expect(fetch).not.toHaveBeenCalled()
})

it.each(['admin', 'collaborator', 'user', null])(
  'checks users directory access for role %s',
  async (role) => {
    const resolve = vi.fn(async () => new Response(null))
    const result = handle({
      event: {
        route: { id: '/users' },
        request: new Request('https://console.example/users'),
        locals: {},
        fetch: async () =>
          Response.json(role ? { user: { id: 'my-account', role } } : null)
      },
      resolve
    } as unknown as Parameters<typeof handle>[0])

    if (role === 'admin' || role === 'collaborator') {
      await expect(result).resolves.toBeInstanceOf(Response)
      expect(resolve).toHaveBeenCalledOnce()
    } else {
      await expect(result).rejects.toMatchObject({ status: 403 })
      expect(resolve).not.toHaveBeenCalled()
    }
  }
)

describe('personal profile', () => {
  it('uses the homepage for accounts without memberships', async () => {
    fetch.mockResolvedValueOnce({ id: userId })
    await expect(loadProfile(event('user', '/profile'))).rejects.toMatchObject({
      status: 303,
      location: '/'
    })
  })

  it.each(['user', 'collaborator'])(
    'shows %s their own profile without loading the admin directory',
    async (role) => {
      await expect(loadProfile(event(role, '/profile'))).resolves.toMatchObject(
        {
          user: { id: userId, organizations: expect.any(Array) }
        }
      )
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(fetch).toHaveBeenCalledWith(`/users/${userId}`)
    }
  )

  it('preserves the admin profile editor', async () => {
    await expect(loadProfile(event('admin', '/profile'))).rejects.toMatchObject(
      {
        status: 302,
        location: `/users/${userId}`
      }
    )
  })

  it('keeps regular users out of the admin editor even on direct links', async () => {
    const page = event('user', `/users/${userId}`)
    await expect(
      loadUser({ ...page, params: { userId } })
    ).rejects.toMatchObject({
      status: 303,
      location: '/profile'
    })
    fetch.mockResolvedValueOnce({ id: userId, organizations: [] })
    await expect(
      loadUser({ ...page, params: { userId } })
    ).rejects.toMatchObject({
      status: 303,
      location: '/'
    })
    await expect(
      loadUser({ ...page, params: { userId: '0123456789abcdef' } })
    ).rejects.toMatchObject({ status: 403 })
    expect(
      fetch.mock.calls.every(([path]) => path === `/users/${userId}`)
    ).toBe(true)
  })
})
