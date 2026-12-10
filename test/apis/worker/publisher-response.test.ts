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

async function jpegResponse(width: number, height: number) {
  const { default: sharp } = await import('sharp')
  const bytes = await sharp({
    create: { width, height, channels: 3, background: 'white' }
  })
    .jpeg()
    .toBuffer()
  return new Response(new Uint8Array(bytes))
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
  await expect(thumbnailSource(info, vi.fn())).rejects.toThrow(
    /Expected an image, received HTML: requested https:.*final https:\/\/images.example\/two, HTTP 200, content-type image\/jpeg/
  )
})

it('requests a 1024px JPEG even when the publisher prefers PNG, and rejects an oversized response', async ({
  onTestFinished
}) => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(await jpegResponse(2501, 100))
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
  await expect(thumbnailSource(info, vi.fn())).rejects.toThrow(
    'Expected a bounded IIIF JPEG'
  )
  expect(String(fetch.mock.calls[0][0])).toBe(
    requested + '/full/512,1024/0/default.jpg'
  )
})

it.for([
  { profile: 'level2', expected: 1024 },
  { profile: 'level2', maxArea: 360000, expected: 600 },
  { profile: 'level0', expected: 1500 }
])(
  'requests $expected px for $profile with a listed size',
  async ({ profile, maxArea, expected }, { onTestFinished }) => {
    const info = Image.parse({
      id: requested,
      type: 'ImageService3',
      protocol: 'http://iiif.io/api/image',
      profile,
      width: 4000,
      height: 4000,
      maxArea,
      sizes: [{ width: 1500, height: 1500 }],
      tiles: [{ width: 256, scaleFactors: [1] }]
    })
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(await jpegResponse(expected, expected))
    onTestFinished(() => fetch.mockRestore())
    await thumbnailSource(info, vi.fn())
    expect(String(fetch.mock.calls[0][0])).toBe(
      `${requested}/full/${expected},${expected}/0/default.jpg`
    )
  }
)

it('allows a 2500px fixed rendition within the pixel budget', async ({
  onTestFinished
}) => {
  const width = 2500
  const height = 1200
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(await jpegResponse(width, height))
  onTestFinished(() => fetch.mockRestore())
  const info = (listedHeight: number) =>
    Image.parse({
      id: requested,
      type: 'ImageService3',
      protocol: 'http://iiif.io/api/image',
      profile: 'level0',
      width: width * 2,
      height: listedHeight * 2,
      sizes: [{ width, height: listedHeight }],
      tiles: [{ width: 256, scaleFactors: [1] }]
    })
  expect((await thumbnailSource(info(height), vi.fn())).input).toBeInstanceOf(
    ArrayBuffer
  )
  expect(String(fetch.mock.calls[0][0])).toBe(
    requested + '/full/2500,1200/0/default.jpg'
  )
  await expect(thumbnailSource(info(height + 1), vi.fn())).rejects.toThrow(
    'no bounded thumbnail'
  )
  expect(fetch).toHaveBeenCalledTimes(1)
})
