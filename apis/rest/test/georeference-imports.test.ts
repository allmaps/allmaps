import { Elysia } from 'elysia'
import { afterEach, expect, test, vi } from 'vitest'
import type { Db } from '@allmaps/db'
import type { RestEnv } from '@allmaps/env/rest'
import { handleApiError } from '../src/elysia.js'
import { createMapsRoutes } from '../src/routes/maps.js'
import { createTestAuth, env, request, sessionForRole } from './helpers.js'

import { fixtureMap } from '../../../test/apis/test/fixtures/map.js'

vi.mock('@allmaps/api-shared/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@allmaps/api-shared/db')>()),
  uploadedMapManifestTasks: vi.fn(async () => [])
}))

vi.mock('@allmaps/api-shared/map-imports', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@allmaps/api-shared/map-imports')>()),
  resolveMapImages: vi.fn()
}))

const importSecret = 'test-live-import-secret-never-use-in-production'
const updatePath = '/maps/map-id'

function createImportApp(
  role: string | null,
  overrides: Partial<RestEnv> = {}
) {
  const sendBatch = vi.fn()
  const { betterAuth, getSession } = createTestAuth(
    role === null ? null : sessionForRole(role)
  )
  const app = new Elysia()
    .onError(handleApiError)
    .decorate('db', {} as Db)
    .decorate('env', { ...env, LIVE_IMPORT_SECRET: importSecret, ...overrides })
    .use(
      createMapsRoutes(betterAuth, env.PUBLIC_SCHEMAS_BASE_URL, {
        bulk: { sendBatch },
        interactive: { sendBatch: vi.fn() }
      })
    )
  return { app, getSession, sendBatch }
}

afterEach(() => vi.unstubAllGlobals())

test.each([
  [null, 401],
  ['user', 401],
  ['collaborator', 401],
  ['admin', 200]
] as const)(
  'REST georeference imports require Admin: %s',
  async (role, status) => {
    const fetch = vi.fn(async () => Response.json({ success: true }))
    vi.stubGlobal('fetch', fetch)
    const { app, getSession } = createImportApp(role)
    expect(
      (await app.handle(request(updatePath, fixtureMap, 'PATCH'))).status
    ).toBe(status)
    expect(fetch).toHaveBeenCalledTimes(status === 200 ? 1 : 0)
    const post = await app.handle(request('/maps', fixtureMap))
    expect(post.status).toBe(status === 200 ? 202 : status)
    expect(getSession).toHaveBeenCalledWith(
      expect.objectContaining({ query: { disableCookieCache: true } })
    )
  }
)

test('forwards only the service credential and blocks redirects for map updates', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ success: true })
  )
  vi.stubGlobal('fetch', fetch)
  const { app } = createImportApp('admin')
  const incoming = request(updatePath, fixtureMap, 'PATCH')
  incoming.headers.set('Cookie', 'allmaps.session_token=private-user-session')
  incoming.headers.set('Authorization', 'Bearer incoming-user-credential')
  const response = await app.handle(incoming)
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toContain('no-store')
  expect(fetch).toHaveBeenLastCalledWith(`https://live.example${updatePath}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${importSecret}`
    },
    redirect: 'manual',
    body: expect.any(String)
  })
  expect(JSON.parse(String(fetch.mock.lastCall?.[1]?.body))).toEqual(fixtureMap)
})

test.each([undefined, ''])(
  'disables imports without a configured secret: %s',
  async (secret) => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const { app } = createImportApp('admin', { LIVE_IMPORT_SECRET: secret })
    for (const [path, method] of [
      ['/maps', 'POST'],
      [updatePath, 'PATCH']
    ]) {
      const response = await app.handle(request(path, {}, method))
      expect(response.status).toBe(503)
      expect(await response.json()).toEqual({
        message: 'Georeference imports are not configured'
      })
    }
    expect(fetch).not.toHaveBeenCalled()
  }
)

test.each([
  'http://live.example',
  'http://localhost.example',
  'https://live.example?mode=test',
  'https://live.example#test',
  'https://username:password@live.example'
])('does not send the secret to an unsafe Live URL: %s', async (url) => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const { app } = createImportApp('admin', { PUBLIC_LIVE_BASE_URL: url })
  expect((await app.handle(request(updatePath, {}, 'PATCH'))).status).toBe(503)
  expect(fetch).not.toHaveBeenCalled()
})

test.each([
  'http://localhost:5497',
  'http://127.0.0.1:5497',
  'http://[::1]:5497'
])('supports local HTTP imports: %s', async (url) => {
  const fetch = vi.fn(async () => Response.json({ success: true }))
  vi.stubGlobal('fetch', fetch)
  const { app } = createImportApp('admin', { PUBLIC_LIVE_BASE_URL: url })
  expect(
    (await app.handle(request(updatePath, fixtureMap, 'PATCH'))).status
  ).toBe(200)
  expect(fetch).toHaveBeenCalledOnce()
})

test.each([
  [401, 502],
  [403, 502],
  [503, 503]
])(
  'reports a Live authentication/configuration failure: %s',
  async (liveStatus, restStatus) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ error: 'Unavailable' }, { status: liveStatus })
      )
    )
    const { app } = createImportApp('admin')
    expect(
      (await app.handle(request(updatePath, fixtureMap, 'PATCH'))).status
    ).toBe(restStatus)
  }
)

test('rejects a Live redirect for map updates', async () => {
  const fetch = vi.fn(async () => Response.redirect('https://other.example'))
  vi.stubGlobal('fetch', fetch)
  const { app } = createImportApp('admin')

  const response = await app.handle(request(updatePath, fixtureMap, 'PATCH'))
  expect(response.status).toBe(502)
  expect(response.headers.has('location')).toBe(false)
  expect(fetch).toHaveBeenCalledOnce()
})

test('queues manifest work only after a map update succeeds', async () => {
  const { uploadedMapManifestTasks } = await import('@allmaps/api-shared/db')
  const manifest = 'https://publisher.example/atlas'
  const task = {
    type: 'import',
    resourceType: 'manifest',
    url: manifest
  } as const
  const sendBatch = vi.fn()
  const { betterAuth } = createTestAuth(sessionForRole('admin'))
  const app = new Elysia()
    .onError(handleApiError)
    .decorate('db', {} as Db)
    .decorate('env', { ...env, LIVE_IMPORT_SECRET: importSecret })
    .use(
      createMapsRoutes(betterAuth, env.PUBLIC_SCHEMAS_BASE_URL, {
        bulk: { sendBatch: vi.fn() },
        interactive: { sendBatch }
      })
    )
  const map = {
    ...fixtureMap,
    resource: {
      ...fixtureMap.resource,
      partOf: [
        {
          type: 'Canvas',
          id: manifest + '/sheet',
          partOf: [{ type: 'Manifest', id: manifest }]
        }
      ]
    }
  }
  const saved = map
  vi.mocked(uploadedMapManifestTasks).mockResolvedValue([task])
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockImplementation(() => Response.json(saved))
  )
  expect((await app.handle(request(updatePath, map, 'PATCH'))).status).toBe(503)
  expect(sendBatch).not.toHaveBeenCalled()
  const response = await app.handle(request(updatePath, map, 'PATCH'))
  expect(await response.json()).toEqual(saved)
  expect(uploadedMapManifestTasks).toHaveBeenLastCalledWith(expect.anything(), [
    map
  ])
  expect(sendBatch).toHaveBeenCalledExactlyOnceWith([
    { contentType: 'json', body: task }
  ])
  sendBatch.mockRejectedValueOnce(new Error('queue unavailable'))
  const partial = await app.handle(request(updatePath, map, 'PATCH'))
  expect(partial.status).toBe(200)
  const data = await partial.json()
  expect(Array.isArray(data) ? data[0] : data).toMatchObject({
    manifestProcessingWarning: expect.stringContaining('Maps saved')
  })
  vi.mocked(uploadedMapManifestTasks).mockResolvedValue([])
})

test.each([
  ['true', 'replace-maps'],
  ['false', 'save-maps-if-empty']
])('queues the correct upload for overwrite=%s', async (overwrite, type) => {
  const { app, sendBatch } = createImportApp('admin')
  const response = await app.handle(
    request('/maps?overwrite=' + overwrite, fixtureMap)
  )
  expect(response.status).toBe(202)
  expect(sendBatch).toHaveBeenCalledExactlyOnceWith([
    { contentType: 'json', body: { type, maps: [fixtureMap] } }
  ])
})

test.each(['', '0', 'FALSE', 'yes', 'true&overwrite=false'])(
  'rejects invalid overwrite=%s before queueing',
  async (value) => {
    const { app, sendBatch } = createImportApp('admin')
    const response = await app.handle(
      request('/maps?overwrite=' + value, fixtureMap)
    )
    expect(response.status).toBe(400)
    expect(sendBatch).not.toHaveBeenCalled()
  }
)

test('accepts a complete map replacement only after the queue accepts it', async () => {
  const { app, sendBatch } = createImportApp('admin')
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const response = await app.handle(request('/maps', [fixtureMap, fixtureMap]))
  expect(response.status).toBe(202)
  expect(await response.text()).toBe('')
  expect(sendBatch).toHaveBeenCalledExactlyOnceWith([
    {
      body: { type: 'replace-maps', maps: [fixtureMap, fixtureMap] },
      contentType: 'json'
    }
  ])
  expect((await app.handle(request('/maps', {}))).status).toBe(400)
  sendBatch.mockRejectedValueOnce(new Error('unavailable'))
  expect((await app.handle(request('/maps', fixtureMap))).status).toBe(503)
  expect(
    (
      await app.handle(
        request('/maps', { ...fixtureMap, id: 'a'.repeat(102400) })
      )
    ).status
  ).toBe(413)
  expect(sendBatch).toHaveBeenCalledTimes(2)
  expect(fetch).not.toHaveBeenCalled()
})
