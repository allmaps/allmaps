import { describe, expect, test } from 'vitest'

import { EmbeddedImage, Image } from '../src/index.js'

import { readJson } from './lib/fs.js'

const tests = [
  {
    filename: 'image.1.gallica.bnf.12148.btv1b53243704g.f1.json',
    size: { width: 790, height: 1106 },
    expectedUrl:
      'https://gallica.bnf.fr/iiif/ark:/12148/btv1b53243704g/f1/full/790,/0/native.jpg'
  },
  {
    filename: 'image.2.rp-A136B927DA744CD2BEA9F1A3FF2271BA.json',
    region: { x: 4096, y: 4096, width: 2330, height: 714 },
    size: { width: 292, height: 90 },
    expectedUrl:
      'https://rotterdamspubliek.nl/iiif/A136B927DA744CD2BEA9F1A3FF2271BA/4096,4096,2330,714/292,/0/default.jpg'
  },
  {
    filename: 'image.2.rp-AD0567937AFC415096DCC6E6686FE32E.json',
    region: { x: 4096, y: 0, width: 2666, height: 4096 },
    size: { width: 334, height: 512 },
    expectedUrl:
      'https://rotterdamspubliek.nl/iiif/AD0567937AFC415096DCC6E6686FE32E/4096,0,2666,4096/334,/0/default.jpg'
  },
  {
    filename: 'image.3.uvacreate-mmph-wae681.json',
    region: { x: 0, y: 0, width: 128, height: 128 },
    size: { width: 128, height: 128 },
    expectedUrl:
      'https://uvacreate.gitlab.io/freedom-of-the-streets/iiif-level0-maps/iiif/mmph_wae681/0,0,128,128/128,128/0/default.jpg'
  },
  {
    filename: 'image.2.sfo-176-270-383-1.json',
    region: { x: 1536, y: 0, width: 162, height: 256 },
    size: { width: 162, height: 256 },
    expectedUrl:
      'https://static.sfomuseum.org/media/176/270/383/1/tiles/1536,0,162,256/162,/0/default.jpg'
  }
]

const preferredFormatTests = [
  {
    filename: 'image.2.toolforge-e8f0e820e00680e69939a97ffccf64e8.json',
    region: { x: 0, y: 0, width: 256, height: 256 },
    size: { width: 256, height: 256 },
    preferredFormats: ['webp', 'png', 'jpg'],
    expectedUrl:
      'http://zoomviewer.toolforge.org/iipsrv.fcgi/?iiif=cache/e8f0e820e00680e69939a97ffccf64e8.tif/0,0,256,256/256,/0/default.png'
  },
  {
    filename: 'image.3.918ecd18c2592080851777620de9bcb5-gottingen.json',
    region: { x: 0, y: 0, width: 512, height: 512 },
    size: { width: 256, height: 256 },
    preferredFormats: ['png', 'webp', 'jpg'],
    expectedUrl:
      'https://iiif.io/api/image/3.0/example/reference/918ecd18c2592080851777620de9bcb5-gottingen/0,0,512,512/256,256/0/default.png'
  },
  {
    filename: 'image.3.918ecd18c2592080851777620de9bcb5-gottingen.json',
    region: { x: 0, y: 0, width: 512, height: 512 },
    size: { width: 256, height: 256 },
    preferredFormats: ['webp', 'jpg'],
    expectedUrl:
      'https://iiif.io/api/image/3.0/example/reference/918ecd18c2592080851777620de9bcb5-gottingen/0,0,512,512/256,256/0/default.webp'
  },
  {
    filename: 'image.3.918ecd18c2592080851777620de9bcb5-gottingen.json',
    region: { x: 0, y: 0, width: 512, height: 512 },
    size: { width: 256, height: 256 },
    preferredFormats: ['avif'],
    expectedUrl:
      'https://iiif.io/api/image/3.0/example/reference/918ecd18c2592080851777620de9bcb5-gottingen/0,0,512,512/256,256/0/default.jpg'
  },
  {
    filename: 'image.3.918ecd18c2592080851777620de9bcb5-gottingen.json',
    region: { x: 0, y: 0, width: 512, height: 512 },
    size: { width: 256, height: 256 },
    preferredFormats: [],
    expectedUrl:
      'https://iiif.io/api/image/3.0/example/reference/918ecd18c2592080851777620de9bcb5-gottingen/0,0,512,512/256,256/0/default.jpg'
  },
  // No preferredFormats specified: falls back to the first server's preferred format from the image JSON
  {
    filename: 'image.3.918ecd18c2592080851777620de9bcb5-gottingen.json',
    region: { x: 0, y: 0, width: 512, height: 512 },
    size: { width: 256, height: 256 },
    expectedUrl:
      'https://iiif.io/api/image/3.0/example/reference/918ecd18c2592080851777620de9bcb5-gottingen/0,0,512,512/256,256/0/default.webp'
  }
]

for (const { filename, region, size, expectedUrl } of tests) {
  let regionStr = 'full'
  if (region) {
    regionStr = `${region.x},${region.y},${region.width},${region.height}`
  }

  let sizeStr = 'full'
  if (size) {
    sizeStr = `${size.width},${size.height}`
  }

  describe(`${regionStr}/${sizeStr} thumbnail for ${filename}`, () => {
    test('should match expected URL', () => {
      const image = readJson(filename)
      const parsedImage = Image.parse(image)
      const imageRequest = { region, size }
      const imageUrl = parsedImage.getImageUrl(imageRequest)
      expect(imageUrl).to.equal(expectedUrl)
    })
  })
}

for (const {
  filename,
  region,
  size,
  preferredFormats,
  expectedUrl
} of preferredFormatTests) {
  describe(`preferred formats for ${filename}`, () => {
    test(`should use ${expectedUrl.split('.').at(-1)}`, () => {
      const image = readJson(filename)
      const parsedImage = Image.parse(image)
      const imageRequest = { region, size }
      const imageUrl = parsedImage.getImageUrl(imageRequest, {
        preferredFormats
      })
      expect(imageUrl).to.equal(expectedUrl)
    })
  })
}

describe('full-size image URLs without an explicit size', () => {
  test('should use full for IIIF Image API 1.x', () => {
    const image = readJson('image.1.gallica.bnf.12148.btv1b53243704g.f1.json')
    const parsedImage = Image.parse(image)
    expect(parsedImage.getImageUrl({})).to.equal(
      'https://gallica.bnf.fr/iiif/ark:/12148/btv1b53243704g/f1/full/full/0/native.jpg'
    )
  })

  test('should use full for IIIF Image API 2.x', () => {
    const image = readJson('image.2.rp-A136B927DA744CD2BEA9F1A3FF2271BA.json')
    const parsedImage = Image.parse(image)
    expect(parsedImage.getImageUrl({})).to.equal(
      'https://rotterdamspubliek.nl/iiif/A136B927DA744CD2BEA9F1A3FF2271BA/full/full/0/default.jpg'
    )
  })

  test('should use max for IIIF Image API 3.x', () => {
    const image = readJson(
      'image.3.918ecd18c2592080851777620de9bcb5-gottingen.json'
    )
    const parsedImage = Image.parse(image)
    expect(parsedImage.getImageUrl({})).to.equal(
      'https://iiif.io/api/image/3.0/example/reference/918ecd18c2592080851777620de9bcb5-gottingen/full/max/0/default.webp'
    )
  })
})

describe('preferred formats for embedded image', () => {
  const imageUrlBase =
    'https://iiif.io/api/image/3.0/example/reference/918ecd18c2592080851777620de9bcb5-gottingen'
  const imageRequest = {
    region: { x: 0, y: 0, width: 512, height: 512 },
    size: { width: 256, height: 256 }
  }

  const createEmbeddedImage = () => {
    return new EmbeddedImage(
      {
        type: 'Image',
        width: 4032,
        height: 3024,
        service: [
          {
            id: imageUrlBase,
            type: 'ImageService3',
            profile: 'level1',
            extraFormats: ['jpg', 'png', 'webp'],
            preferredFormats: ['webp', 'jpg']
          }
        ]
      },
      {
        parsedCanvas: {
          id: 'https://example.org/canvas/p1',
          type: 'Canvas',
          width: 4032,
          height: 3024,
          items: []
        }
      }
    )
  }

  test('should use preferred format from the embedded image service', () => {
    const embeddedImage = createEmbeddedImage()
    const url = embeddedImage.getImageUrl(imageRequest)
    expect(url).to.equal(`${imageUrlBase}/0,0,512,512/256,256/0/default.webp`)
  })

  test('should prefer explicitly passed formats over the embedded image service', () => {
    const embeddedImage = createEmbeddedImage()
    const url = embeddedImage.getImageUrl(imageRequest, {
      preferredFormats: ['png']
    })
    expect(url).to.equal(`${imageUrlBase}/0,0,512,512/256,256/0/default.png`)
  })
})

describe('Image service requests', () => {
  const base = 'https://example.org/iiif'
  test.each([
    [base, base + '/info.json'],
    [base + '/info.json/', base + '/info.json'],
    [
      base + '/a%252Fb/?token=a%2Bb#part',
      base + '/a%252Fb/info.json?token=a%2Bb'
    ],
    [base + '?IIIF=/a.jp2', base + '?IIIF=/a.jp2/info.json'],
    [
      base + '?x=1&iiif=%2Fmap/&token=+%20',
      base + '?x=1&iiif=%2Fmap/info.json&token=+%20'
    ]
  ])('builds an idempotent info URL for %s', (uri, expected) => {
    expect(Image.getInfoUrl(uri)).toBe(expected)
    expect(Image.getInfoUrl(expected)).toBe(expected)
  })

  test.each([
    base + '/abc%252F123?token=1+2',
    base + '?IIIF=path/123.jp2&token=a%2Bb',
    base + '?next=https://example.org/?iiif=abc'
  ])('round trips the service identifier for %s', (uri) => {
    expect(Image.getServiceUrl(Image.getInfoUrl(uri))).toBe(uri)
  })

  test('keeps the query after the JPEG request', () => {
    const image = Image.parse(readJson('image.3.uvacreate-mmph-wae681.json'))
    image.uri = base + '?token=a%2Bb'
    expect(image.getImageUrl({})).toBe(
      base + '/full/max/0/default.jpg?token=a%2Bb'
    )
  })
})
