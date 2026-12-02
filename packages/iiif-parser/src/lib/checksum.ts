import { generateChecksum } from '@allmaps/id'
import { generateChecksum as checksumSync } from '@allmaps/id/sync'
import { ImageSchema, ManifestSchema } from '../schemas/iiif.js'

function checksumData(type: 'image' | 'manifest', source: unknown) {
  const schema = type === 'image' ? ImageSchema : ManifestSchema
  // The parser produces Date objects for navDate. Serialize them as ISO dates.
  return JSON.parse(JSON.stringify(schema.parse(source)))
}

/** Compute a checksum of the IIIF fields Allmaps parses, including normalized dates. */
export function generateIiifChecksum(
  type: 'image' | 'manifest',
  source: unknown
) {
  return generateChecksum(checksumData(type, source))
}

/** Compute the parsed checksum synchronously when attaching a source to an edit. */
export function generateIiifChecksumSync(
  type: 'image' | 'manifest',
  source: unknown
) {
  return checksumSync(checksumData(type, source))
}
