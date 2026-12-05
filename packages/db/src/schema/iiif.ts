import {
  integer,
  pgSchema,
  timestamp,
  jsonb,
  text,
  boolean,
  primaryKey,
  index,
  type PgColumn
} from 'drizzle-orm/pg-core'

import { defineRelationsPart } from 'drizzle-orm'

import { organizationUrls } from './organizations.js'

import { createTimestamp, createGeneratedDomain } from '../shared.js'

import type { LanguageString } from '@allmaps/iiif-parser'

// =================================================================================================
// IIIF schema
// =================================================================================================

export const iiifSchema = pgSchema('iiif')

export const images = iiifSchema.table(
  'images',
  {
    id: text('id').notNull().primaryKey(),
    uri: text('uri').notNull(),
    domain: createGeneratedDomain((): PgColumn => images.uri),
    width: integer('width'),
    height: integer('height'),
    data: jsonb('data'),
    thumbnailUpdatedAt: timestamp('thumbnail_updated_at', {
      withTimezone: true,
      precision: 6
    }),
    embedded: boolean('embedded').notNull().default(true),
    archived: boolean('archived').notNull().default(false),
    containsMaps: boolean('contains_maps'),
    checksum: text('checksum'),
    createdAt: createTimestamp('created_at'),
    updatedAt: createTimestamp('updated_at')
  },
  (table) => [
    index().on(table.domain),
    index('images_domain_id_idx').on(table.domain, table.id)
  ]
)

export const imageAliases = iiifSchema.table(
  'image_aliases',
  {
    imageId: text('image_id').primaryKey(),
    canonicalImageId: text('canonical_image_id')
      .notNull()
      .references(() => images.id)
  },
  (table) => [index().on(table.canonicalImageId)]
)

export const canvases = iiifSchema.table('canvases', {
  id: text('id').notNull().primaryKey(),
  uri: text('uri').notNull(),
  domain: createGeneratedDomain((): PgColumn => canvases.uri),
  label: jsonb('label').$type<LanguageString>(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  createdAt: createTimestamp('created_at'),
  updatedAt: createTimestamp('updated_at')
})

export const manifests = iiifSchema.table(
  'manifests',
  {
    id: text('id').notNull().primaryKey(),
    uri: text('uri').notNull(),
    domain: createGeneratedDomain((): PgColumn => manifests.uri),
    label: jsonb('label').$type<LanguageString>(),
    data: jsonb('data'),
    checksum: text('checksum'),
    createdAt: createTimestamp('created_at'),
    updatedAt: createTimestamp('updated_at')
  },
  (table) => [index().on(table.domain)]
)

export const canvasesToImages = iiifSchema.table(
  'canvases_images',
  {
    canvasId: text('canvas_id')
      .notNull()
      .references(() => canvases.id),
    imageId: text('image_id')
      .notNull()
      .references(() => images.id)
  },
  (table) => [
    primaryKey({ columns: [table.canvasId, table.imageId] }),
    index('canvas_to_images_canvas_id_idx').on(table.canvasId),
    index('canvas_to_images_image_id_idx').on(table.imageId),
    index('canvas_to_images_composite_idx').on(table.canvasId, table.imageId)
  ]
)

export const manifestsToCanvases = iiifSchema.table(
  'manifests_canvases',
  {
    manifestId: text('manifest_id')
      .notNull()
      .references(() => manifests.id),
    canvasId: text('canvas_id')
      .notNull()
      .references(() => canvases.id),
    // NULL for legacy links, empty after indexing if no trusted group was found.
    imageServiceUris: text('image_service_uris').array()
  },
  (table) => [
    primaryKey({ columns: [table.manifestId, table.canvasId] }),
    index('manifests_canvases_service_uris_idx').using(
      'gin',
      table.imageServiceUris
    ),
    index('manifests_to_canvases_manifest_id_idx').on(table.manifestId),
    index('manifests_to_canvases_canvas_id_idx').on(table.canvasId),
    index('manifests_to_canvases_composite_idx').on(
      table.manifestId,
      table.canvasId
    )
  ]
)

// Manifests and canvases have a many-to-many relationship
// Canvases and images have a many-to-many relationship

export const iiifRelationsPart = defineRelationsPart(
  {
    images,
    canvases,
    canvasesToImages,
    manifests,
    manifestsToCanvases,
    organizationUrls
  },
  (r) => ({
    canvases: {
      organizationUrl: r.one.organizationUrls({
        from: r.canvases.domain,
        to: r.organizationUrls.url,
        where: {
          type: 'domain'
        }
      }),
      manifests: r.many.manifests({
        from: r.canvases.id.through(r.manifestsToCanvases.canvasId),
        to: r.manifests.id.through(r.manifestsToCanvases.manifestId)
      }),
      images: r.many.images({
        from: r.canvases.id.through(r.canvasesToImages.canvasId),
        to: r.images.id.through(r.canvasesToImages.imageId)
      })
    },
    manifests: {
      canvases: r.many.canvases(),
      organizationUrl: r.one.organizationUrls({
        from: r.manifests.domain,
        to: r.organizationUrls.url,
        where: {
          type: 'domain'
        }
      })
    }
  })
)
