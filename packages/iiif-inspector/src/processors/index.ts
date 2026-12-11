import { registerProcessors } from './registry.js'
import { year } from './year.js'

export const getMetadataProcessors = registerProcessors([year])

export type {
  JsonValue,
  MetadataProcessor,
  ProcessingResource,
  ResourceType
} from './registry.js'
