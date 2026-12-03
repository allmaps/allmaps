import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { inputDir, readJSONFile } from './shared.js'
import {
  Annotation0Schema,
  Annotation1Schema,
  AnnotationWithAllmapsSchema,
  validateAnnotation,
  parseAnnotation,
  generateAnnotation
} from '../src/index.js'

const annotationFilename = 'annotation.parse-generate.json'
const mapFilename = 'map.parse-generate.json'

describe('Generating an annotation from a parsed annotation', () => {
  test('Annotation should equal generated annotation', () => {
    const annotation = readJSONFile(path.join(inputDir, annotationFilename))
    const maps = parseAnnotation(annotation)

    const map = maps[0]
    const generatedAnnotation = generateAnnotation(map)

    expect(generatedAnnotation).toMatchObject(annotation as object)
  })
})

describe('Parsing a generated annotation', () => {
  test('Map should equal parsed map', () => {
    const map = readJSONFile(path.join(inputDir, mapFilename))
    const annotation = generateAnnotation(map)

    const parsedMaps = parseAnnotation(annotation)
    const parsedMap = parsedMaps[0]

    expect(parsedMap).toMatchObject(map as object)
  })
})

describe('Parsing provider homepages', () => {
  test('Invalid homepage URLs should be omitted', () => {
    const map = readJSONFile(path.join(inputDir, mapFilename)) as {
      resource: {
        provider?: unknown
      }
    }

    map.resource.provider = [
      {
        label: { none: ['Example Organization'] },
        homepage: [
          { id: 'https://example.org/' },
          { id: 'example.org' },
          { id: 'not a url' }
        ]
      }
    ]

    const annotation = generateAnnotation(map)

    expect(annotation).toMatchObject({
      target: {
        source: {
          provider: [
            {
              homepage: [{ id: 'https://example.org/' }]
            }
          ]
        }
      }
    })
  })

  test('Invalid annotation homepage URLs should be omitted', () => {
    const map = readJSONFile(path.join(inputDir, mapFilename))
    const annotation = generateAnnotation(map) as {
      target: {
        source: {
          provider?: unknown
        }
      }
    }

    annotation.target.source.provider = [
      {
        label: { none: ['Example Organization'] },
        homepage: [
          { id: 'https://example.org/' },
          { id: 'example.org' },
          { id: 'not a url' }
        ]
      }
    ]

    const parsedMaps = parseAnnotation(annotation)

    expect(parsedMaps[0]).toMatchObject({
      resource: {
        provider: [
          {
            homepage: [{ id: 'https://example.org/' }]
          }
        ]
      }
    })
  })
})

describe('Generating annotations with invalid resource dimensions', () => {
  test('Non-positive resource dimensions should be omitted', () => {
    const map = readJSONFile(path.join(inputDir, mapFilename)) as {
      resource: {
        width: number
        height: number
      }
    }

    map.resource.width = 0
    map.resource.height = 0

    const annotation = generateAnnotation(map) as {
      target: {
        source: {
          width?: number
          height?: number
        }
        selector: {
          value: string
        }
      }
    }

    const serializedSource = JSON.parse(
      JSON.stringify(annotation.target.source)
    )

    expect(annotation.target.source.width).toBeUndefined()
    expect(annotation.target.source.height).toBeUndefined()
    expect(serializedSource).not.toHaveProperty('width')
    expect(serializedSource).not.toHaveProperty('height')
    expect(annotation.target.selector.value).toBe(
      '<svg><polygon points="117,120 113,1776 4587,1772 4568,101" /></svg>'
    )
  })
})

describe('Parsing annotations without motivation', () => {
  test('Version 0 schema should preserve omission', () => {
    const annotation = readJSONFile(
      path.join(inputDir, 'annotation.motivation-missing.json')
    ) as Record<string, unknown>

    const parsedAnnotation = Annotation0Schema.parse(annotation)

    expect(parsedAnnotation).not.toHaveProperty('motivation')
    expect(parseAnnotation(annotation)).toHaveLength(1)
  })

  test('Version 1 schema should preserve omission', () => {
    const annotation = readJSONFile(
      path.join(inputDir, 'annotation.canvas-target-motivation-missing.json')
    ) as Record<string, unknown>

    const parsedAnnotation = Annotation1Schema.parse(annotation)

    expect(parsedAnnotation).not.toHaveProperty('motivation')
    expect(parseAnnotation(annotation)).toHaveLength(1)
  })
})

const extensionContext =
  'https://schemas.allmaps.org/annotation-metadata/1/context.json'

test('generation only includes Allmaps metadata when requested', () => {
  const map = readJSONFile(path.join(inputDir, mapFilename))
  const metadata = {
    hasVersion: 'https://example.org/maps/a@1',
    allmapsAnalysis: { scale: 0, area: 0, estimatedDepictionYear: 1890 }
  }
  const link = {
    id: 'https://example.org/images/a',
    type: 'AnnotationPage',
    hasVersion: 'https://example.org/images/a@1'
  }
  const enriched = {
    ...map,
    ...metadata,
    resource: { ...map.resource, seeAlso: [link] }
  }
  const plain = generateAnnotation(map)
  expect(generateAnnotation(enriched)).toEqual(plain)
  expect(generateAnnotation(enriched, { allmaps: false })).toEqual(plain)
  expect(generateAnnotation(map, { allmaps: true })).toEqual(plain)
  const annotation = generateAnnotation(enriched, { allmaps: true })
  expect(annotation).toMatchObject({
    hasVersion: metadata.hasVersion,
    target: { source: { seeAlso: [link] } },
    body: { allmapsAnalysis: metadata.allmapsAnalysis }
  })
  expect(annotation).not.toHaveProperty('allmapsAnalysis')
  expect(AnnotationWithAllmapsSchema.parse(annotation)).toMatchObject({
    target: { source: { seeAlso: [link] } }
  })
  expect(
    generateAnnotation(
      { ...map, resource: enriched.resource },
      { allmaps: true }
    )['@context']
  ).toContain(extensionContext)
  expect(annotation['@context']).toEqual([
    extensionContext,
    ...(plain['@context'] as string[])
  ])
  expect(generateAnnotation(parseAnnotation(annotation)[0])).toEqual(plain)
})

test('generation includes the extension per page item', () => {
  const map = readJSONFile(path.join(inputDir, mapFilename))
  const maps = [
    map,
    { ...map, allmapsAnalysis: { area: 0 } },
    { ...map, hasVersion: undefined }
  ]
  const page = generateAnnotation(maps, { allmaps: true })
  if (page.type !== 'AnnotationPage') throw new Error('Expected a page')
  expect(page.items).toEqual(
    maps.map((map) => generateAnnotation(map, { allmaps: true }))
  )
  expect(page.items[1]).toHaveProperty('body.allmapsAnalysis', { area: 0 })
  expect(page.items[1]['@context']).toContain(extensionContext)
  expect(page.items[0]).toEqual(page.items[2])
  expect(page.items[0]['@context']).not.toContain(extensionContext)
})

test('malformed optional metadata only fails explicit extension validation', () => {
  const map = readJSONFile(path.join(inputDir, mapFilename))
  const invalid = { ...map, allmapsAnalysis: { area: 'invalid' } }
  expect(generateAnnotation(invalid)).toEqual(generateAnnotation(map))
  expect(() => generateAnnotation(invalid, { allmaps: true })).toThrow()
  const annotation = generateAnnotation(map)
  if (annotation.type !== 'Annotation')
    throw new Error('Expected an annotation')
  const malformed = {
    ...annotation,
    body: { ...annotation.body, allmapsAnalysis: invalid.allmapsAnalysis }
  }
  expect(parseAnnotation(malformed)).toEqual(parseAnnotation(annotation))
  expect(validateAnnotation(malformed)).toEqual(validateAnnotation(annotation))
  expect(AnnotationWithAllmapsSchema.safeParse(malformed).success).toBe(false)
})

test('the core parser handles mixed annotation versions and ignores legacy metadata', () => {
  const v0 = readJSONFile(
    path.join(inputDir, 'annotation.motivation-missing.json')
  )
  const v1 = readJSONFile(path.join(inputDir, 'annotation.canvas-target.json'))
  const page = { type: 'AnnotationPage', items: [v1, v0] }
  const maps = parseAnnotation(page)
  expect(maps).toEqual(page.items.flatMap(parseAnnotation))
  expect(maps[0]).not.toHaveProperty('_allmaps')
  const regenerated = generateAnnotation(
    { ...maps[0], _allmaps: v1.body._allmaps },
    { allmaps: true }
  )
  expect(regenerated).not.toHaveProperty('body._allmaps')
  expect(regenerated['@context']).not.toContain(extensionContext)
})
