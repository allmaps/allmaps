import { generateChecksum } from '@allmaps/id'
import { ImageSchema, ManifestSchema } from '../schemas/iiif.js'

/** Compute a checksum of the IIIF fields Allmaps parses, including normalized dates. */
export function generateIiifChecksum(
  type: 'image' | 'manifest',
  source: unknown
) {
  const schema = type === 'image' ? ImageSchema : ManifestSchema
  // The parser produces Date objects for navDate. Serialize them as ISO dates.
  const data = JSON.parse(JSON.stringify(schema.parse(source)))
  return generateChecksum(data)
}
