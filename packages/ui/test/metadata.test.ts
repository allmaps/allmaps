import assert from 'node:assert/strict'
import test from 'node:test'
import type { GeoreferencedMap, PartOfItem } from '@allmaps/annotation'
import { svelteLoader } from './helpers/svelte-loader.ts'

const {
  decodeHtmlEntities,
  findManifests,
  getCanonicalCanvas,
  getCanonicalManifest,
  getMapsHierarchy,
  getMapTitleParts,
  getOrganizationSummary,
  labelFromPartOfItem,
  parseRichTextValue,
  parseSafeHref,
  parseSafeHtmlParts
} = await import('../src/lib/metadata.ts')
svelteLoader.deregister()

const manifest: PartOfItem = {
  id: 'https://example.org/manifest',
  type: 'Manifest',
  label: { nl: ['Atlas van de stad'], en: ['City atlas'] }
}
const canvas: PartOfItem = {
  id: 'https://example.org/canvas',
  type: 'Canvas',
  label: { none: ['Sheet 1'] },
  partOf: [manifest]
}
const imageId = 'https://example.org/image'

function createMap(
  id: string,
  resource: Partial<GeoreferencedMap['resource']> = {}
): GeoreferencedMap {
  return {
    id: 'https://example.org/maps/' + id,
    type: 'GeoreferencedMap',
    resource: { id: imageId, type: 'ImageService3', ...resource },
    gcps: [],
    resourceMask: [
      [0, 0],
      [1, 0],
      [1, 1]
    ]
  }
}

test('prefers a distinct canvas and its own manifest over an image service alias', () => {
  const alias = {
    ...canvas,
    id: imageId + '/info.json',
    partOf: [{ ...manifest, id: 'https://example.org/other' }]
  }
  const map = createMap('1', { id: imageId + '/', partOf: [alias, canvas] })
  assert.equal(getCanonicalCanvas(map)?.id, canvas.id)
  assert.equal(getCanonicalManifest(map)?.id, manifest.id)
  assert.equal(findManifests([canvas])[0].parent?.id, canvas.id)
  assert.equal(
    getCanonicalCanvas(createMap('2', { partOf: [alias] }))?.id,
    alias.id
  )
  assert.equal(
    getCanonicalManifest(createMap('3', { partOf: [manifest] }))?.id,
    manifest.id
  )
})

test('uses a distinct catalog title or deduplicated manifest and canvas labels', () => {
  const map = createMap('1', { partOf: [canvas] })
  assert.deepEqual(getMapTitleParts(map, '  City center  '), ['City center'])
  assert.deepEqual(getMapTitleParts(map, 'City atlas'), [
    'City atlas',
    'Sheet 1'
  ])
  assert.equal(labelFromPartOfItem(canvas), 'Sheet 1')
  const duplicate = createMap('2', {
    partOf: [{ ...canvas, label: manifest.label }]
  })
  assert.deepEqual(getMapTitleParts(duplicate), ['City atlas'])
})

test('ignores placeholder titles and falls back to the annotation identifier', () => {
  const map = createMap('42', {
    partOf: [{ ...manifest, label: { en: [' - '] } }]
  })
  assert.deepEqual(getMapTitleParts(map, '-'), ['Map 42'])
  assert.deepEqual(getMapTitleParts(undefined, ' ', map.id), ['Map 42'])
  assert.deepEqual(getMapTitleParts(), [])
})

test('groups maps by image within each parent and preserves input order', () => {
  const first = createMap('1', { partOf: [canvas] })
  const second = createMap('2', { partOf: [canvas] })
  const other = createMap('3', {
    partOf: [{ ...canvas, id: canvas.id + '/2' }]
  })
  const standalone = createMap('4', {
    partOf: [{ ...canvas, partOf: undefined }]
  })
  const image = createMap('5')
  const hierarchy = getMapsHierarchy([first, other, standalone, image, second])
  const canvases = hierarchy.mapsByManifest?.[0].mapsByCanvas
  assert.equal(hierarchy.mapsByManifest?.[0].manifest.id, manifest.id)
  assert.deepEqual(
    canvases?.map((group) => group.mapsByImage[0].maps),
    [[first, second], [other]]
  )
  assert.deepEqual(hierarchy.mapsByCanvas?.[0].mapsByImage[0].maps, [
    standalone
  ])
  assert.deepEqual(hierarchy.mapsByImage?.[0].maps, [image])
})

test('keeps invalid annotations with their images and skips missing resources', () => {
  const map = createMap('1', { partOf: [canvas] })
  const invalid = { id: 'a', message: 'Invalid mask', resource: map.resource }
  const explicit = {
    id: 'b',
    message: 'Missing points',
    resource: createMap('2').resource,
    canvas,
    manifest
  }
  const hierarchy = getMapsHierarchy([map], [invalid, explicit])
  const images = hierarchy.mapsByManifest?.[0].mapsByCanvas[0].mapsByImage
  assert.deepEqual(images, [
    {
      resource: map.resource,
      maps: [map],
      invalidAnnotations: [invalid, explicit]
    }
  ])
  assert.deepEqual(
    getMapsHierarchy([], [{ ...explicit, resource: undefined }]),
    {}
  )
  assert.deepEqual(
    getMapsHierarchy([], [invalid]).mapsByManifest?.[0].mapsByCanvas[0]
      .mapsByImage[0].maps,
    []
  )
})

const archive = {
  label: { en: ['Archive'] },
  homepage: [{ id: 'https://archive.example.org' }]
}
const museum = { label: { en: ['Museum'] } }
const archiveMaps = ['1', '2', '3'].map((id) =>
  createMap(id, { provider: [archive] })
)
const museumMap = createMap('4', { provider: [museum] })
const unknown = createMap('5')

test('summarizes a common provider or one covering at least 60% of a mixed set', () => {
  const organization = { label: archive.label, url: archive.homepage[0].id }
  assert.deepEqual(getOrganizationSummary(archiveMaps), {
    organization,
    otherOrganizationCount: 0
  })
  assert.deepEqual(
    getOrganizationSummary([...archiveMaps, museumMap, unknown]),
    { organization, otherOrganizationCount: 1 }
  )
  assert.equal(getOrganizationSummary([archiveMaps[0], museumMap]), undefined)
  assert.equal(getOrganizationSummary([...archiveMaps, unknown]), undefined)
})

test('uses the selected map even if it has no provider', () => {
  const maps = [...archiveMaps, museumMap, unknown]
  assert.deepEqual(
    getOrganizationSummary(maps, museumMap.id)?.organization.label,
    museum.label
  )
  assert.equal(getOrganizationSummary(maps, unknown.id), undefined)
})

test('parses metadata links and line breaks without emitting HTML', () => {
  assert.deepEqual(
    parseRichTextValue(
      'By <span><a href="https://example.org/?a=1&amp;b=2">A &amp; B</a></span><br/>Archive'
    ),
    [
      { type: 'text', value: 'By ' },
      { type: 'link', href: 'https://example.org/?a=1&b=2', label: 'A & B' },
      { type: 'break' },
      { type: 'text', value: 'Archive' }
    ]
  )
  assert.equal(
    parseSafeHref(' mailto:maps@example.org '),
    'mailto:maps@example.org'
  )
  assert.equal(parseSafeHref('/relative'), undefined)
})

test('falls back to text for unsupported, unsafe or unbalanced markup', () => {
  for (const value of [
    '<strong>Map</strong>',
    '<a href="javascript&#58;alert(1)">Map</a>',
    '<a data-href="https://example.org">Map</a>',
    '<a href="https://example.org">Map',
    '<a href="https://example.org"><span>Map</a></span>'
  ]) {
    assert.equal(parseSafeHtmlParts(value), undefined)
    assert.deepEqual(parseRichTextValue(value), [{ type: 'text', value }])
  }
})

test('decodes supported entities in plain text only when requested', () => {
  assert.deepEqual(parseRichTextValue('A &amp; B'), [
    { type: 'text', value: 'A &amp; B' }
  ])
  assert.deepEqual(parseRichTextValue('A &amp; B', { decodeText: true }), [
    { type: 'text', value: 'A & B' }
  ])
  assert.equal(
    decodeHtmlEntities('&#169;&nbsp;&#xAE; &constructor; &#x110000;'),
    '© ® &constructor; &#x110000;'
  )
})
