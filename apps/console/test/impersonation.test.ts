import { expect, it, vi } from 'vitest'
import { load as loadLayout } from '../src/routes/+layout.server.js'
import { load as loadUser } from '../src/routes/users/[userId]/+page.server.js'
import { consoleEnv } from '../src/lib/server/console-env.js'
import type { ConsoleUser } from '../src/lib/types.js'

const { fetchUser } = vi.hoisted(() => ({ fetchUser: vi.fn() }))
vi.mock('../src/lib/server/rest.js', () => ({ restFetch: fetchUser }))
vi.mock('../src/lib/server/console-env.js', () => ({
  consoleEnv: { PUBLIC_REST_BASE_URL: '' }
}))

const local = 'http://localhost:5519'
const localApi = 'http://localhost:5499'
const dev = 'https://dev.console.allmaps.org'
const devApi = 'https://dev.api.allmaps.org'
const production = 'https://console.allmaps.org'
const adminId = '1234567890abcdef'
const memberId = 'fedcba0987654321'

function layout(
  origin: string,
  api: string,
  role = 'admin',
  active = false,
  configuredOrigin: string | undefined = undefined
) {
  consoleEnv.PUBLIC_IMPERSONATION_ORIGIN = configuredOrigin
  consoleEnv.PUBLIC_REST_BASE_URL = api
  fetchUser.mockResolvedValue({ id: memberId, role: 'user' })
  return loadLayout({
    url: new URL('/', origin),
    route: { id: '/' },
    locals: {
      getConsoleSession: async () => ({
        user: { id: role === 'admin' ? adminId : memberId, role },
        session: { id: 'session', impersonatedBy: active ? adminId : null }
      })
    }
  } as unknown as Parameters<typeof loadLayout>[0])
}

it.each([
  [local, localApi],
  [dev, devApi]
])(
  'shows only admins the switch and only temporary sessions the return control on %s',
  async (origin, api) => {
    await expect(
      layout(origin, api, 'admin', false, origin)
    ).resolves.toMatchObject({
      canImpersonate: true,
      isImpersonating: false
    })
    for (const role of ['user', 'collaborator']) {
      await expect(
        layout(origin, api, role, false, origin)
      ).resolves.toMatchObject({
        canImpersonate: false,
        isImpersonating: false
      })
      await expect(
        layout(origin, api, role, true, origin)
      ).resolves.toMatchObject({
        canImpersonate: false,
        isImpersonating: true
      })
    }
  }
)

it.each([
  [production, 'https://api.allmaps.org', production],
  [production, devApi, dev],
  [local, 'https://api.allmaps.org', local],
  [local, localApi, undefined],
  [dev, devApi, undefined],
  [local, localApi, 'http://localhost:5520'],
  ['https://pr-test.preview.console.allmaps.org', devApi, dev],
  ['https://dev.console.allmaps.org.example.com', devApi, dev]
] as const)(
  'hides both controls on %s with %s and origin %s',
  async (origin, api, configuredOrigin) => {
    for (const active of [false, true])
      await expect(
        layout(origin, api, 'admin', active, configuredOrigin)
      ).resolves.toMatchObject({
        canImpersonate: false,
        isImpersonating: false
      })
  }
)

it('only offers account switching for eligible targets', async () => {
  const parent = await layout(local, localApi, 'admin', false, local)
  const detail = (user: ConsoleUser) => {
    fetchUser.mockResolvedValueOnce(user).mockResolvedValueOnce([])
    return loadUser({
      params: { userId: user.id },
      parent: async () => parent
    } as unknown as Parameters<typeof loadUser>[0])
  }
  for (const role of ['user', 'collaborator']) {
    await expect(detail({ id: memberId, role })).resolves.toMatchObject({
      canImpersonateUser: true
    })
  }
  for (const target of [
    { id: adminId },
    { id: memberId, role: 'admin' },
    { id: memberId, banned: true },
    { id: memberId, isAnonymous: true }
  ]) {
    await expect(detail(target)).resolves.toMatchObject({
      canImpersonateUser: false
    })
  }
})
