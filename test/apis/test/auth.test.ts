import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseRestEnv } from '@allmaps/env/rest'
import { parseBetterAuthEnv } from '@allmaps/env/better-auth'
import { apiEnvironment } from '@allmaps/tools-apis'
import { createTestEnvironment } from './helpers/environment.ts'
import { createTestContext, type TestContext } from './helpers/context.ts'

it.each([{ GITHUB_CLIENT_ID: 'client' }, { GITHUB_CLIENT_SECRET: 'secret' }])(
  'rejects an incomplete credential pair %j',
  (github) => {
    const env = apiEnvironment(
      createTestEnvironment(github),
      'pglite',
      'auth-test'
    )
    expect(() => parseRestEnv(env)).toThrow(
      'Set both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET'
    )
    expect(() => parseBetterAuthEnv(env)).toThrow(
      'Set both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET'
    )
  }
)

describe('optional GitHub authentication with local PGlite', () => {
  let context: TestContext
  beforeAll(async () => {
    context = await createTestContext()
  })
  afterAll(async () => {
    await context?.close()
  })

  it('does not advertise GitHub when it is not configured', async () => {
    expect(
      context.betterAuth.auth.options.socialProviders.github
    ).toBeUndefined()
    const root = await context.rest.handle(
      new Request(`${context.env.PUBLIC_REST_BASE_URL}/`)
    )
    expect(root.status).toBe(200)
    expect(await root.json()).toHaveProperty('loginMethods', [])
    const login = await context.rest.handle(
      new Request(`${context.env.PUBLIC_REST_BASE_URL}/login/github`)
    )
    expect(login.status).toBe(404)
    expect(await login.json()).toMatchObject({
      error: 'GitHub login is not configured'
    })
  })
})

it('lets an admin assign and remove Collaborator without granting admin access', async () => {
  const context = await createTestContext({ seed: 'demo' })
  const origin = context.env.PUBLIC_REST_BASE_URL
  const request = (path: string, init?: RequestInit) =>
    context.rest.handle(new Request(`${origin}${path}`, init))
  const login = async (slug: string) => {
    const response = await request(`/__dev/login/${slug}`, { method: 'POST' })
    expect(response.status).toBe(200)
    return response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0])
      .join('; ')
  }
  try {
    const adminCookie = await login('local-admin')
    const editor = context.seedCatalog!.users.find(
      ({ slug }) => slug === 'local-editor'
    )!
    const setRole = (cookie: string, role: string) =>
      request('/auth/admin/set-role', {
        method: 'POST',
        headers: {
          Origin: origin,
          Cookie: cookie,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ userId: editor.id, role })
      })
    const promoted = await setRole(adminCookie, 'collaborator')
    expect(promoted.status).toBe(200)
    expect(await promoted.json()).toMatchObject({
      user: { role: 'collaborator' }
    })

    const collaboratorCookie = await login(editor.slug)
    const readSession = () =>
      request('/auth/get-session?disableCookieCache=true', {
        headers: { Cookie: collaboratorCookie }
      })
    expect(await (await readSession()).json()).toMatchObject({
      user: { id: editor.id, role: 'collaborator' }
    })
    const directory = (path: string) =>
      request(path + '?limit=-1', { headers: { Cookie: collaboratorCookie } })
    for (const path of ['/users', '/organizations']) {
      const response = await directory(path)
      expect(response.status).toBe(200)
      expect(response.headers.get('Cache-Control')).toBe('private, no-store')
      expect((await response.json()).length).toBeGreaterThan(1)
    }
    expect((await setRole(collaboratorCookie, 'admin')).status).toBe(403)
    expect(await (await readSession()).json()).toMatchObject({
      user: { role: 'collaborator' }
    })

    const demoted = await setRole(adminCookie, 'user')
    expect(demoted.status).toBe(200)
    expect(await demoted.json()).toMatchObject({ user: { role: 'user' } })
    for (const path of ['/users', '/organizations']) {
      expect((await directory(path)).status).toBe(403)
    }
  } finally {
    await context.close()
  }
})
