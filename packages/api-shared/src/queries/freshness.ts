import { and, eq, isNotNull } from 'drizzle-orm'
import { schema, type DbOrTx } from '@allmaps/db'

export async function findMatchingSource(
  db: DbOrTx,
  type: 'image' | 'manifest',
  id: string,
  checksum: string
) {
  const source = type === 'image' ? schema.images : schema.manifests
  const [saved] = await db
    .select({ id: source.id, uri: source.uri })
    .from(source)
    .where(
      and(
        eq(source.id, id),
        eq(source.checksum, checksum),
        isNotNull(source.data)
      )
    )
  return saved
}
