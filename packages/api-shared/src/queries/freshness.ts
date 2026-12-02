import { generateId } from '@allmaps/id/sync'
import { and, eq, isNotNull, exists } from 'drizzle-orm'
import { schema, type DbOrTx } from '@allmaps/db'

export async function findMatchingSource(
  db: DbOrTx,
  type: 'image' | 'manifest',
  id: string,
  checksum: string,
  editedImageUri?: string
) {
  const source = type === 'image' ? schema.images : schema.manifests
  const [saved] = await db
    .select({ id: source.id, uri: source.uri })
    .from(source)
    .where(
      and(
        eq(source.id, id),
        eq(source.checksum, checksum),
        isNotNull(source.data),
        editedImageUri
          ? exists(
              db
                .select({ id: schema.canvasesToImages.imageId })
                .from(schema.manifestsToCanvases)
                .innerJoin(
                  schema.canvasesToImages,
                  eq(
                    schema.canvasesToImages.canvasId,
                    schema.manifestsToCanvases.canvasId
                  )
                )
                .where(
                  and(
                    eq(schema.manifestsToCanvases.manifestId, id),
                    eq(
                      schema.canvasesToImages.imageId,
                      generateId(editedImageUri)
                    )
                  )
                )
            )
          : undefined
      )
    )
  return saved
}
