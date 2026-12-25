import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createElysia } from '@allmaps/api-shared/elysia'
import { validateGeoreferencedMap } from '@allmaps/annotation'
import { parseRestEnv } from '@allmaps/env/rest'

import { createApp as createRestApp } from '../../../apis/rest/src/app.ts'
import { createApp as createAnnotationsApp } from '../../../apis/annotations/src/app.ts'
import { nodeAdapter } from '../../../tools/apis/src/node-adapter.ts'
import { createTestContext, type TestContext } from './helpers/context.ts'

describe('API references', () => {
  const schemasBaseUrl = 'https://schemas.example.org'
  const docsBaseUrl = 'https://docs.example.org'
  const homepageBaseUrl = 'https://example.org'
  const termsUrl = new URL('/terms#hosted-allmaps-services', homepageBaseUrl)
    .href
  let context: TestContext
  let references: Array<{
    name: string
    baseUrl: string
    handle: (request: Request) => Promise<Response>
  }>

  beforeAll(async () => {
    vi.stubGlobal('fetch', () => {
      throw new Error('OpenAPI tests must not make network requests')
    })
    context = await createTestContext()
    const { db, betterAuth } = context
    const env = parseRestEnv({
      ...context.env,
      PUBLIC_SCHEMAS_BASE_URL: schemasBaseUrl,
      PUBLIC_DOCS_BASE_URL: docsBaseUrl,
      PUBLIC_HOMEPAGE_BASE_URL: homepageBaseUrl
    })
    // Import the API sources so these checks cannot pass against stale dist files.
    references = [
      {
        name: 'REST',
        baseUrl: env.PUBLIC_REST_BASE_URL,
        handle: createElysia({ adapter: nodeAdapter() })
          .decorate('env', env)
          .decorate('db', db)
          .use(createRestApp(env, betterAuth)).handle
      },
      {
        name: 'Annotations',
        baseUrl: env.PUBLIC_ANNOTATIONS_BASE_URL,
        handle: createElysia({ adapter: nodeAdapter() })
          .decorate('env', env)
          .decorate('db', db)
          .use(createAnnotationsApp(env, betterAuth)).handle
      }
    ]
  })

  afterAll(async () => {
    try {
      await context?.close()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each(['REST', 'Annotations'])(
    'serves the %s spec with its own server URL and cross-origin access',
    async (name) => {
      const reference = references.find((reference) => reference.name === name)!
      const response = await reference.handle(
        new Request(`${reference.baseUrl}/openapi.json`, {
          headers: { Origin: 'https://dev.docs.allmaps.org' }
        })
      )
      expect(response.status).toBe(200)
      expect(response.headers.get('access-control-allow-origin')).toBe(
        'https://dev.docs.allmaps.org'
      )
      const spec = await response.json()
      expect(spec.servers).toEqual([{ url: reference.baseUrl }])
      expect(spec.info.termsOfService).toBe(termsUrl)
      expect(spec.paths['/maps']).toBeDefined()

      expect(spec.paths['/maps'].get.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'intersects',
            in: 'query',
            style: 'form',
            explode: false
          }),
          expect.objectContaining({
            name: 'containedBy',
            in: 'query',
            style: 'form',
            explode: false
          })
        ])
      )

      expect(
        Object.keys(spec.paths).some((path) => path.includes('/lists'))
      ).toBe(false)
      expect(spec.tags).not.toContainEqual({ name: 'Lists' })
    }
  )

  it.each(['REST', 'Annotations'])(
    'accepts both coordinate and date encodings on the %s API',
    async (name) => {
      const reference = references.find((reference) => reference.name === name)!

      for (const query of [
        'intersects=52.01,4.36&containedBy=51.98,4.30,52.05,4.42&modifiedAfter=2023-06-22&modifiedBefore=2023-06-22T12:00:00Z',
        'intersects=52.01&intersects=4.36&containedBy=51.98&containedBy=4.30&containedBy=52.05&containedBy=4.42&modifiedAfter=2023-06-22T12:00:00Z&modifiedBefore=2023-06-22'
      ]) {
        const response = await reference.handle(
          new Request(`${reference.baseUrl}/maps?${query}`)
        )
        expect(response.status, query).toBe(200)
      }
    }
  )

  it('documents session access for statistics and ordering for both directories', async () => {
    const rest = references.find(({ name }) => name === 'REST')!
    const response = await rest.handle(
      new Request(rest.baseUrl + '/openapi.json')
    )
    const { paths, tags } = await response.json()
    expect(tags).toContainEqual({ name: 'Statistics' })
    for (const path of [
      '/statistics',
      '/statistics/history',
      '/statistics/scopes',
      '/statistics/domains',
      '/statistics/organizations',
      '/organizations/{organizationId}/statistics',
      '/organizations/{organizationId}/statistics/history'
    ]) {
      expect(paths[path]?.get).toMatchObject({
        tags: ['Statistics'],
        security: [{ sessionCookie: [] }, { bearerAuth: [] }]
      })
    }
    for (const path of ['/users', '/organizations']) {
      expect(paths[path].get.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'sort', in: 'query' }),
          expect.objectContaining({ name: 'dir', in: 'query' })
        ])
      )
    }
  })

  it('publishes configured schema references and valid examples for REST writes', async () => {
    const reference = references.find(({ name }) => name === 'REST')!
    const response = await reference.handle(
      new Request(reference.baseUrl + '/openapi.json')
    )
    const { paths } = await response.json()

    const replaceMaps = paths['/maps'].post
    expect(paths['/maps/if-empty']).toBeUndefined()
    expect(replaceMaps.parameters).toContainEqual(
      expect.objectContaining({
        name: 'overwrite',
        in: 'query',
        required: false,
        schema: { type: 'boolean', default: true }
      })
    )
    const replaceBody = replaceMaps.requestBody.content['application/json']
    expect(
      validateGeoreferencedMap(replaceBody.examples.single.value)
    ).toMatchObject({
      type: 'GeoreferencedMap'
    })
    expect(
      validateGeoreferencedMap(replaceBody.examples.batch.value)
    ).toHaveLength(1)

    const updateBody =
      paths['/maps/{mapId}'].patch.requestBody.content['application/json']
    const mapSchemas = [2, 1].map((version) => ({
      $ref: `${schemasBaseUrl}/map/${version}/schema.json`
    }))
    expect(replaceBody.schema.anyOf).toEqual([
      ...mapSchemas,
      ...mapSchemas.map((items) => ({ type: 'array', items }))
    ])
    expect(updateBody.schema.anyOf).toEqual(mapSchemas)
    expect(validateGeoreferencedMap(updateBody.example)).toMatchObject({
      type: 'GeoreferencedMap'
    })
  })
})
