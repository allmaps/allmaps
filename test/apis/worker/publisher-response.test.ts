import { expect, it, vi } from 'vitest'
import { Image } from '@allmaps/iiif-parser'
import { fetchIiifDocument, fetchIiifResource } from '@allmaps/api-shared/db'
import { thumbnailSource } from '@allmaps/api-shared/thumbnails'

const requested = 'https://maps.example/one'
const final = 'https://images.example/two'
function publisherResponse(body: string, type: string, status = 200) {
  const response = new Response(body, {
    status,
    headers: { 'content-type': type }
  })
  Object.defineProperty(response, 'url', { value: final })
  return response
}

it('reports an HTML manifest with the requested and final URLs', async ({
  onTestFinished
}) => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(
      publisherResponse(
        '<!doctype html><title>Unavailable</title>',
        'application/json'
      )
    )
  onTestFinished(() => fetch.mockRestore())
  await expect(fetchIiifDocument(requested, 'manifest')).rejects.toThrow(
    'Expected a IIIF manifest, received HTML: requested https://maps.example/one, final https://images.example/two, HTTP 200, content-type application/json'
  )
  fetch.mockResolvedValue(publisherResponse('{"type":"Manifest"}', 'text/html'))
  await expect(fetchIiifDocument(requested, 'manifest')).resolves.toEqual({
    data: { type: 'Manifest' },
    url: final
  })
})

it.each([404, 502])(
  'preserves HTTP %i for the workflow retry policy',
  async (status) => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(publisherResponse('Unavailable', 'text/plain', status))
    try {
      await expect(fetchIiifResource(requested)).rejects.toMatchObject({
        name: 'ResourceFetchError',
        status,
        message: expect.stringContaining(
          'requested https://maps.example/one, final https://images.example/two, HTTP ' +
            status +
            ', content-type text/plain'
        )
      })
    } finally {
      fetch.mockRestore()
    }
  }
)

it('identifies HTML returned for a thumbnail before decoding it', async ({
  onTestFinished
}) => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(
      publisherResponse('<html>Unavailable</html>', 'image/jpeg')
    )
  onTestFinished(() => fetch.mockRestore())
  const info = Image.parse({
    '@context': 'http://iiif.io/api/image/3/context.json',
    id: requested,
    type: 'ImageService3',
    protocol: 'http://iiif.io/api/image',
    profile: 'level2',
    width: 2000,
    height: 1000
  })
  await expect(thumbnailSource(info)).rejects.toThrow(
    /Expected an image, received HTML: requested https:.*final https:\/\/images.example\/two, HTTP 200, content-type image\/jpeg/
  )
})

it('requests a 1024px JPEG even when the publisher prefers PNG, and rejects an oversized response', async ({
  onTestFinished
}) => {
  const { default: sharp } = await import('sharp')
  const jpeg = await sharp({
    create: { width: 2001, height: 100, channels: 3, background: 'white' }
  })
    .jpeg()
    .toBuffer()
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(new Uint8Array(jpeg)))
  onTestFinished(() => fetch.mockRestore())
  const info = Image.parse({
    id: requested,
    type: 'ImageService3',
    protocol: 'http://iiif.io/api/image',
    profile: 'level2',
    preferredFormats: ['png'],
    extraFormats: ['png'],
    width: 3000,
    height: 6000
  })
  await expect(thumbnailSource(info)).rejects.toThrow(
    'Expected a bounded IIIF JPEG'
  )
  expect(String(fetch.mock.calls[0][0])).toBe(
    requested + '/full/512,1024/0/default.jpg'
  )
})
