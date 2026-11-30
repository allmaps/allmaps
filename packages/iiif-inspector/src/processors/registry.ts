import type { Canvas, Image, Manifest } from '@allmaps/iiif-parser'

export type ProcessingResource = Manifest | Canvas | Image
export type ResourceType = ProcessingResource['type']
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue | undefined }

type ProcessorResult = { value: JsonValue; details?: JsonValue }

export type MetadataProcessor = {
  kind: string
  version: number
  resourceTypes: readonly ResourceType[]
  derive: (resource: ProcessingResource) => ProcessorResult
}

export function defineProcessor<const K extends ResourceType>(definition: {
  kind: string
  version: number
  resourceTypes: readonly K[]
  derive: (
    resource: Extract<ProcessingResource, { type: K }>
  ) => ProcessorResult
}): MetadataProcessor {
  return {
    ...definition,
    derive(resource) {
      if (!definition.resourceTypes.some((type) => type === resource.type)) {
        throw new Error(`Cannot derive ${definition.kind} for ${resource.type}`)
      }
      return definition.derive(
        resource as Extract<ProcessingResource, { type: K }>
      )
    }
  }
}

export function registerProcessors(processors: readonly MetadataProcessor[]) {
  const byType = new Map<ResourceType, Map<string, MetadataProcessor>>()
  for (const processor of processors) {
    for (const type of processor.resourceTypes) {
      const byKind = byType.get(type) ?? new Map<string, MetadataProcessor>()
      if (byKind.has(processor.kind)) {
        throw new Error(`Duplicate processor for ${type}: ${processor.kind}`)
      }
      byKind.set(processor.kind, processor)
      byType.set(type, byKind)
    }
  }
  return (type: ResourceType) => Array.from(byType.get(type)?.values() ?? [])
}
