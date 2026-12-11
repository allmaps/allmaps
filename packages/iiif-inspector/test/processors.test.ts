import { expect, test } from 'vitest'
import {
  defineProcessor,
  registerProcessors
} from '../src/processors/registry.js'

test('registers a metadata kind independently for each resource type', () => {
  const manifest = defineProcessor({
    kind: 'label',
    version: 1,
    resourceTypes: ['manifest'],
    derive: (resource) => ({ value: resource.uri })
  })
  const image = defineProcessor({
    ...manifest,
    resourceTypes: ['image'],
    derive: (resource) => ({ value: resource.uri })
  })
  const processors = registerProcessors([manifest, image])

  expect(processors('manifest')).toEqual([manifest])
  expect(processors('image')).toEqual([image])
  expect(processors('canvas')).toEqual([])
  expect(() => registerProcessors([manifest, manifest])).toThrow(
    'Duplicate processor for manifest: label'
  )
})
