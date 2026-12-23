import { expect, it } from 'vitest'

import { schema } from '@allmaps/db'
import { createTestContext } from './helpers/context.ts'

it('merges domains in ID order and wraps independently per organization', async ({
  onTestFinished
}) => {
  const { db, rest, env, close } = await createTestContext()
  onTestFinished(close)

  const organizations = ['alpha', 'beta']
  await db.insert(schema.organizations).values(
    organizations.map((id) => ({
      id,
      name: id,
      slug: id,
      createdAt: new Date()
    }))
  )
  await db.insert(schema.organizationUrls).values([
    { organizationId: 'alpha', url: 'alpha.test', type: 'domain' },
    { organizationId: 'alpha', url: 'other.test', type: 'domain' },
    { organizationId: 'beta', url: 'beta.test', type: 'domain' }
  ])
  await db.insert(schema.manifests).values(
    organizations.map((id) => ({
      id,
      uri: 'https://' + id + '.test/manifest'
    }))
  )
  await db.insert(schema.canvases).values(
    organizations.map((id) => ({
      id,
      uri: 'https://' + id + '.test/canvas',
      width: 1000,
      height: 1000
    }))
  )
  await db
    .insert(schema.manifestsToCanvases)
    .values(organizations.map((id) => ({ manifestId: id, canvasId: id })))

  // Short zero prefixes sort before any random 16-digit hex ID, x and y after.
  const images = [
    { id: '000', domain: 'alpha', canvasId: 'alpha' },
    { id: 'x1', domain: 'alpha', canvasId: 'alpha', containsMaps: false },
    { id: 'x2', domain: 'alpha', canvasId: 'alpha' },
    { id: 'x3', domain: 'alpha', canvasId: 'beta' },
    { id: 'x4', domain: 'other', canvasId: 'alpha' },
    { id: 'x5', domain: 'alpha', canvasId: 'alpha' },
    { id: 'x6', domain: 'other', canvasId: 'alpha' },
    { id: '0', domain: 'beta', canvasId: 'beta' },
    { id: '00', domain: 'beta', canvasId: 'beta' },
    { id: 'y1', domain: 'beta', canvasId: 'beta' }
  ]
  await db.insert(schema.images).values(
    images.map(({ id, domain, containsMaps }) => ({
      id,
      uri: 'https://' + domain + '.test/' + id,
      containsMaps
    }))
  )
  await db
    .insert(schema.canvasesToImages)
    .values(images.map(({ id, canvasId }) => ({ imageId: id, canvasId })))
  await db
    .insert(schema.imageAliases)
    .values({ imageId: 'x2', canonicalImageId: 'x5' })

  async function sample(requireOrganizationManifest: boolean) {
    const url = new URL('/images/random', env.PUBLIC_REST_BASE_URL)
    url.searchParams.append('organizationId', 'beta')
    url.searchParams.append('organizationId', 'alpha')
    url.searchParams.set('georeferenced', 'false')
    url.searchParams.set('limitPerOrganization', '2')
    url.searchParams.set(
      'requireOrganizationManifest',
      String(requireOrganizationManifest)
    )
    const response = await rest.handle(new Request(url))
    expect(response.status).toBe(200)
    const result: { id: string }[] = await response.json()
    return result.map(({ id }) => id.split('/').pop())
  }

  expect(await sample(true)).toEqual(['y1', '0', 'x4', 'x5'])
  expect(await sample(false)).toEqual(['y1', '0', 'x3', 'x4'])
})
