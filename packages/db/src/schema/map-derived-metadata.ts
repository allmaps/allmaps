import {
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp
} from 'drizzle-orm/pg-core'
import { images } from './iiif.js'

// A logical map may have many revision rows. Each process tracks just the inputs it uses.
export const mapDerivedMetadata = pgTable(
  'map_derived_metadata',
  {
    imageId: text('image_id')
      .notNull()
      .references(() => images.id, { onDelete: 'cascade' }),
    mapId: text('map_id').notNull(),
    kind: text('kind').notNull(),
    inputChecksum: text('input_checksum').notNull(),
    processorVersion: integer('processor_version').notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true }),
    value: jsonb('value')
  },
  (table) => [primaryKey({ columns: [table.imageId, table.mapId, table.kind] })]
)
