import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  text,
  uniqueIndex
} from 'drizzle-orm/pg-core'

import { createTimestamp } from '../shared.js'
import { iiifSchema, images, manifests, manifestsToCanvases } from './iiif.js'

export const derivedMetadata = iiifSchema.table(
  'derived_metadata',
  {
    canvasProcessorVersion: integer('canvas_processor_version'),
    manifestId: text('manifest_id').references(() => manifests.id, {
      onDelete: 'cascade'
    }),
    canvasId: text('canvas_id'),
    imageId: text('image_id').references(() => images.id, {
      onDelete: 'cascade'
    }),
    kind: text('kind').notNull(),
    value: jsonb('value'),
    details: jsonb('details'),
    sourceChecksum: text('source_checksum').notNull(),
    processorVersion: integer('processor_version').notNull(),
    computedAt: createTimestamp('computed_at')
  },
  (table) => [
    check(
      'derived_metadata_target',
      sql`(${table.manifestId} IS NOT NULL AND ${table.imageId} IS NULL)
          OR (${table.manifestId} IS NULL AND ${table.canvasId} IS NULL AND ${table.imageId} IS NOT NULL)`
    ),
    foreignKey({
      columns: [table.manifestId, table.canvasId],
      foreignColumns: [
        manifestsToCanvases.manifestId,
        manifestsToCanvases.canvasId
      ]
    }).onDelete('cascade'),
    uniqueIndex('derived_metadata_manifest_kind')
      .on(table.manifestId, table.kind)
      .where(
        sql`${table.manifestId} IS NOT NULL AND ${table.canvasId} IS NULL`
      ),
    uniqueIndex('derived_metadata_canvas_kind')
      .on(table.manifestId, table.canvasId, table.kind)
      .where(sql`${table.canvasId} IS NOT NULL`),
    uniqueIndex('derived_metadata_image_kind')
      .on(table.imageId, table.kind)
      .where(sql`${table.imageId} IS NOT NULL`),
    index('derived_metadata_year_idx')
      .on(table.value)
      .where(sql`${table.kind} = 'year'`)
  ]
)
