import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createElysia, apiExamples } from '@allmaps/api-shared/elysia'
import { validateGeoreferencedMap } from '@allmaps/annotation'
import { parseRestEnv } from '@allmaps/env/rest'

import { createApp as createRestApp } from '../../../apis/rest/src/app.ts'
import { createApp as createAnnotationsApp } from '../../../apis/annotations/src/app.ts'
import { nodeAdapter } from '../../../tools/apis/src/node-adapter.ts'
import { createTestContext, type TestContext } from './helpers/context.ts'

describe.each([
  {
    environment: 'development',
    docsBaseUrl: 'https://dev.docs.allmaps.org',
    homepageBaseUrl: 'https://dev.allmaps.org'
  },
  {
    environment: 'production',
    docsBaseUrl: 'https://docs.allmaps.org',
    homepageBaseUrl: 'https://allmaps.org'
  },
  {
    environment: 'localhost',
    docsBaseUrl: 'http://localhost:5517/',
    homepageBaseUrl: 'http://localhost:5511/'
  }
])('API references in $environment', ({ docsBaseUrl, homepageBaseUrl }) => {
  const apiDocsUrl = new URL('/apis', docsBaseUrl).href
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

      const canvasMapsPath =
        name === 'Annotations'
          ? '/canvases/{canvasId}'
          : '/canvases/{canvasId}/maps'

      for (const path of ['/maps', canvasMapsPath]) {
        expect(spec.paths[path].get.parameters).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              name: 'intersects',
              in: 'query',
              style: 'form',
              explode: false,
              schema: {
                type: 'array',
                items: { type: 'number' },
                minItems: 2,
                maxItems: 4,
                not: { minItems: 3, maxItems: 3 }
              },
              examples: {
                point: { summary: 'Latitude, longitude', value: [52.01, 4.36] },
                bounds: {
                  summary: 'South, west, north, east',
                  value: [51.98, 4.3, 52.05, 4.42]
                }
              }
            }),
            expect.objectContaining({
              name: 'containedBy',
              in: 'query',
              style: 'form',
              explode: false,
              schema: {
                type: 'array',
                items: { type: 'number' },
                minItems: 4,
                maxItems: 4
              }
            }),
            ...['modifiedAfter', 'modifiedBefore'].map((name) =>
              expect.objectContaining({
                name,
                in: 'query',
                schema: {
                  type: 'string',
                  anyOf: [
                    expect.objectContaining({ type: 'string', format: 'date' }),
                    expect.objectContaining({
                      type: 'string',
                      format: 'date-time',
                      pattern: 'Z$'
                    })
                  ]
                },
                examples: expect.objectContaining({
                  date: expect.objectContaining({ value: '2023-06-22' }),
                  timestamp: expect.objectContaining({
                    value: '2023-06-22T12:00:00Z'
                  })
                })
              })
            )
          ])
        )
      }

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

  it('documents the REST write bodies and published-coverage response', async () => {
    const reference = references.find(({ name }) => name === 'REST')!
    const response = await reference.handle(
      new Request(reference.baseUrl + '/openapi.json')
    )
    const { paths } = await response.json()

    const replaceMaps = paths['/maps'].post
    const replaceBody = replaceMaps.requestBody.content['application/json']
    expect(replaceMaps.description).toContain('Replace all current maps')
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
    expect(validateGeoreferencedMap(updateBody.example)).toMatchObject({
      type: 'GeoreferencedMap'
    })

    const importBody =
      paths['/images'].post.requestBody.content['application/json'].schema
    expect(importBody.examples).toMatchObject([
      { url: apiExamples.lynnImageService + '/info.json' },
      [
        { url: apiExamples.lynnImageService + '/info.json' },
        { url: expect.any(String) }
      ]
    ])

    const coverage = paths['/images/{imageId}/georeferenced'].get
    expect(
      coverage.responses[200].content['application/json'].schema.examples
    ).toMatchObject([{ georeferenced: true, georeferencedMapCount: 1 }])
  })

  it('documents versioned Annotations URLs and their response formats', async () => {
    const reference = references.find(({ name }) => name === 'Annotations')!
    const response = await reference.handle(
      new Request(reference.baseUrl + '/openapi.json')
    )
    const { paths } = await response.json()

    const getMap = paths['/maps/{mapId}'].get
    expect(getMap.description).toContain('GeoJSON `Feature`')
    expect(getMap.parameters).toContainEqual(
      expect.objectContaining({
        in: 'path',
        name: 'mapId',
        schema: expect.objectContaining({
          examples: [
            apiExamples.saigonMapId,
            `${apiExamples.saigonMapId}@${apiExamples.saigonMapVersion}`
          ]
        })
      })
    )
    expect(paths['/manifests/{manifestId}'].get.description).toContain(
      '`AnnotationPage`'
    )
  })

  it.each(['REST', 'Annotations'])(
    'links the %s root to the docs site and removes the embedded docs page',
    async (name) => {
      const reference = references.find((reference) => reference.name === name)!
      const response = await reference.handle(new Request(reference.baseUrl))
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        docs: apiDocsUrl,
        terms: termsUrl
      })
      const oldDocs = await reference.handle(
        new Request(`${reference.baseUrl}/docs`)
      )
      expect(oldDocs.status).toBe(404)
    }
  )
})
