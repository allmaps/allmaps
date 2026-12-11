import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createElysia } from '@allmaps/api-shared/elysia'
import { createAuth } from '@allmaps/db/auth'
import type { Db } from '@allmaps/db'
import { applyCachePolicy } from '../../../packages/api-shared/src/elysia/cache-policy.ts'
import { createRequestDatabase } from '../../../packages/db/src/request.ts'
import { createApp as createRestApp } from '../../../apis/rest/src/app.ts'
import { createApp as createAnnotationsApp } from '../../../apis/annotations/src/app.ts'
import { nodeAdapter } from '../../../tools/apis/src/node-adapter.ts'
import { createTestContext, type TestContext } from './helpers/context.ts'

const short = 'public, max-age=30, s-maxage=30'
const medium = 'public, max-age=60, s-maxage=300'
const long =
  'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800'
const privatePolicy = 'private, no-store'

it.each(['/auth/get-session', '/login/github', '/logout'])(
  'overrides public headers on %s',
  (path) => {
    const headers = new Headers({ 'Cache-Control': medium })
    applyCachePolicy(new Request('https://api.example' + path), 200, headers)
    expect(headers.get('Cache-Control')).toBe(privatePolicy)
  }
)

describe('public and private API cache policies', () => {
  let context: TestContext
  const database = createRequestDatabase<Db>()
  let apps: {
    rest: ReturnType<typeof makeRest>
    annotations: ReturnType<typeof makeAnnotations>
  }
  let mapId: string
  let userId: string
  let cookie: string
  const makeRest = (ctx: TestContext) =>
    createElysia({ adapter: nodeAdapter() })
      .decorate('env', ctx.env)
      .derive(() => ({ db: database.db }))
      .use(createRestApp(ctx.env, createAuth(ctx.env, database.db)))
  const makeAnnotations = (ctx: TestContext) =>
    createElysia({ adapter: nodeAdapter() })
      .decorate('env', ctx.env)
      .derive(() => ({ db: database.db }))
      .use(createAnnotationsApp(ctx.env, createAuth(ctx.env, database.db)))

  beforeAll(async () => {
    vi.stubGlobal('fetch', () => {
      throw new Error('Cache tests must not access the network')
    })
    context = await createTestContext({ seed: 'demo' })
    apps = { rest: makeRest(context), annotations: makeAnnotations(context) }
    const catalog = context.seedCatalog!
    mapId = catalog.maps[0].id
    userId = catalog.users[0].id
    const login = await context.rest.handle(
      new Request(
        `${context.env.PUBLIC_REST_BASE_URL}/__dev/login/local-admin`,
        { method: 'POST' }
      )
    )
    expect(login.status).toBe(200)
    cookie = login.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ')
  })
  afterAll(async () => {
    try {
      await context?.close()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  function request(
    api: 'rest' | 'annotations',
    path: string,
    init?: RequestInit
  ) {
    const base =
      api === 'rest'
        ? context.env.PUBLIC_REST_BASE_URL
        : context.env.PUBLIC_ANNOTATIONS_BASE_URL
    return database.run(context.db, () =>
      apps[api].handle(new Request(base + path, init))
    )
  }
  for (const api of ['rest', 'annotations'] as const) {
    it(`${api} applies cache policy to anonymous reads, credentials and errors`, async () => {
      const maps = await request(api, '/maps', {
        headers: { Origin: 'https://example.org' }
      })
      expect(maps.status).toBe(200)
      expect(maps.headers.get('Cache-Control')).toBe(short)
      expect(maps.headers.get('Vary')?.split(/,\s*/)).toEqual(
        expect.arrayContaining(['origin', 'cookie', 'authorization'])
      )
      expect(maps.headers.get('Access-Control-Allow-Origin')).toBe(
        'https://example.org'
      )
      const detail = await request(api, `/maps/${mapId}`)
      expect(detail.status).toBe(200)
      expect(detail.headers.get('Cache-Control')).toBe(medium)
      const signed = await request(api, `/maps/${mapId}`, {
        headers: { Authorization: 'Bearer test' }
      })
      expect(signed.headers.get('Cache-Control')).toBe(privatePolicy)
      const missing = await request(api, '/maps/0000000000000000')
      expect(missing.status).toBe(404)
      expect(missing.headers.get('Cache-Control')).toBe(privatePolicy)
    })
    it(`${api}: mounted auth responses and cookies are uncached`, async () => {
      const response = await request(api, '/auth/sign-in/anonymous', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      })
      expect(response.status).toBe(200)
      expect(response.headers.getSetCookie().length).toBeGreaterThan(0)
      expect(response.headers.get('Cache-Control')).toBe(privatePolicy)
      const session = await request(api, '/auth/get-session', {
        headers: { Cookie: cookie }
      })
      expect(session.status).toBe(200)
      expect((await session.json()).user.id).toBe(userId)
      expect(session.headers.get('Cache-Control')).toBe(privatePolicy)
    })
    it(`${api}: preserves signed-in access to elevated map limits`, async () => {
      // More than 50 real rows makes a silently lost session observable.
      await context.client.query(
        `
        INSERT INTO maps (id, image_id, checksum, image_checksum, version, latest, data, resource_mask, geo_mask)
        SELECT 'cace9000' || lpad(to_hex(n), 8, '0'), image_id, checksum, image_checksum,
          version, latest, data, resource_mask, geo_mask
        FROM maps CROSS JOIN generate_series(1, 55) AS n
        WHERE id = $1 AND latest`,
        [mapId]
      )
      try {
        const publicRead = await request(api, '/maps?limit=51')
        const origin = 'https://latest.allmaps.org'
        const signedInRead = await request(api, '/maps?limit=51', {
          headers: { Cookie: cookie, ...(api === 'rest' && { Origin: origin }) }
        })
        if (api === 'rest') {
          expect(signedInRead.headers.get('Access-Control-Allow-Origin')).toBe(
            origin
          )
          expect(
            signedInRead.headers.get('Access-Control-Allow-Credentials')
          ).toBe('true')
        }
        expect(publicRead.status).toBe(200)
        expect(signedInRead.status).toBe(200)
        const publicData = await publicRead.json()
        const signedInData = await signedInRead.json()
        expect(
          api === 'rest' ? publicData.length : publicData.items.length
        ).toBe(50)
        expect(
          api === 'rest' ? signedInData.length : signedInData.items.length
        ).toBe(51)
        expect(signedInRead.headers.get('Cache-Control')).toBe(privatePolicy)
      } finally {
        await context.client.query("DELETE FROM maps WHERE id LIKE 'cace9000%'")
      }
    })
  }
  it('authenticated list writes and interactive deletion transactions remain uncached', async () => {
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' }
    const created = await request('rest', '/lists', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Cache policy transaction' })
    })
    expect(created.status).toBe(200)
    expect(created.headers.get('Cache-Control')).toBe(privatePolicy)
    const list = await created.json()
    const read = await request('rest', `/lists/${list.id}`, { headers })
    expect(read.status).toBe(200)
    expect(read.headers.get('Cache-Control')).toBe(privatePolicy)
    const deleted = await request('rest', `/lists/${list.id}`, {
      method: 'DELETE',
      headers
    })
    expect(deleted.status).toBe(200)
    expect(await deleted.json()).toEqual({ success: true })
    expect(deleted.headers.get('Cache-Control')).toBe(privatePolicy)
    const missing = await request('rest', `/lists/${list.id}`, { headers })
    expect(missing.status).toBe(404)
    expect(missing.headers.get('Cache-Control')).toBe(privatePolicy)
  })
  it('allows long-lived public caching for projections', async () => {
    const response = await request('rest', '/projections')
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe(long)
  })
})
