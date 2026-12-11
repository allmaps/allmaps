import { canonicalImageId, lockImageIds } from '@allmaps/api-shared/db'
import ShareDB from 'sharedb'
import { DbImageDocumentSchema, getImageDocumentMaps } from '@allmaps/db/maps'

import { and, eq, sql, type InferModel } from 'drizzle-orm'

import { schema } from '@allmaps/db/schema'

import type { Callback } from '@allmaps/api-shared/types'
import type { Db, Operation } from '@allmaps/db'

const DB = ShareDB.DB

type OpsRow = InferModel<typeof schema.ops>

function parseJsonColumn<T>(value: unknown): T {
  if (typeof value === 'string') {
    return JSON.parse(value) as T
  }

  return value as T
}

function queryRows<Row>(result: Row[] | { rows: Row[] }): Row[] {
  return Array.isArray(result) ? result : result.rows
}

export default class PostgresDB extends DB {
  db: Db

  constructor(postgresContext: { db: Db }) {
    super()
    this.db = postgresContext.db
  }

  // Persists an op and snapshot if it is for the next version. Calls back with
  // callback(err, succeeded)
  commit(
    collection: string,
    id: string,
    op: unknown,
    snapshot: ShareDB.Snapshot,
    options: { onlyIfEmpty?: boolean } | null,
    callback: Callback<boolean>
  ) {
    const serializedSnapshotData = JSON.stringify(snapshot.data)
    const serializedOp = JSON.stringify(op)

    /*
     * op: CreateOp {
     *   src: '24545654654646',
     *   seq: 1,
     *   v: 0,
     *   create: { type: 'http://sharejs.org/types/JSONv0', data: { ... } },
     *   m: { ts: 12333456456 } }
     * }
     * snapshot: PostgresSnapshot
     */
    /*
     * This query uses common table expression to upsert the snapshot table
     * (iff the new version is exactly 1 more than the latest table or if
     * the document id does not exists)
     *
     * It will then insert into the ops table if it is exactly 1 more than the
     * latest table or it the first operation and iff the previous insert into
     * the snapshot table is successful.
     *
     * This result of this query the version of the newly inserted operation
     * If either the ops or the snapshot insert fails then 0 rows are returned
     *
     * If 0 zeros are return then the callback must return false
     *
     * Casting is required as postgres thinks that collection and doc_id are
     * not varchar
     */
    const query = this.db.transaction(async (tx) => {
      if (collection === 'images') {
        await lockImageIds(tx, [id])
        if ((await canonicalImageId(tx, id)) !== id)
          throw new Error('Image moved; reopen it before editing')
        if (options?.onlyIfEmpty) {
          const [current] = await tx
            .select({ data: schema.snapshots.data })
            .from(schema.snapshots)
            .where(
              and(
                eq(schema.snapshots.collection, collection),
                eq(schema.snapshots.docId, id)
              )
            )
          // The document can be newer than its debounced map projection.
          // Also protect current map rows from imports that predate snapshots.
          const hasMaps =
            (current &&
              Object.keys(
                getImageDocumentMaps(DbImageDocumentSchema.parse(current.data))
              ).length > 0) ||
            !!(await tx.query.maps.findFirst({
              where: { imageId: id, latest: true },
              columns: { id: true }
            }))
          if (hasMaps)
            throw Object.assign(new Error('Image already has maps'), {
              code: 'IMAGE_ALREADY_HAS_MAPS'
            })
        }
      }
      return tx.execute<{ version: number }>(sql`WITH snapshot_id AS (
        INSERT INTO snapshots (collection, doc_id, doc_type, version, data)
        SELECT ${collection}::varchar collection, ${id}::varchar doc_id, ${snapshot.type} doc_type, ${snapshot.v} v, ${serializedSnapshotData}::jsonb d
        WHERE ${snapshot.v} = (
          SELECT version + 1 v
          FROM snapshots
          WHERE collection = ${collection} AND doc_id = ${id}
          FOR UPDATE
        ) OR NOT EXISTS (
          SELECT 1
          FROM snapshots
          WHERE collection = ${collection} AND doc_id = ${id}
          FOR UPDATE
        )
        ON CONFLICT (collection, doc_id)
        DO UPDATE SET
          version = ${snapshot.v}, data = ${serializedSnapshotData}::jsonb, doc_type = ${snapshot.type}, updated_at = NOW()
        RETURNING version
      )
      INSERT INTO ops (collection, doc_id, version, operation)
      SELECT ${collection}::varchar collection, ${id}::varchar doc_id, ${snapshot.v} v, ${serializedOp}::jsonb operation
      WHERE (
        ${snapshot.v} = (
          SELECT MAX(version) + 1
          FROM ops
          WHERE collection = ${collection} AND doc_id = ${id}
        ) OR NOT EXISTS (
          SELECT 1
          FROM ops
          WHERE collection = ${collection} AND doc_id = ${id}
        )
      ) AND EXISTS (SELECT 1 FROM snapshot_id)
      RETURNING version`)
    })

    query
      .then((res) => {
        if (queryRows(res).length === 0) {
          callback(null, false)
        } else {
          callback(null, true)
        }
      })
      .catch((err) => callback(err))
  }

  // Get the named document from the database. The callback is called with (err,
  // snapshot). A snapshot with a version of zero is returned if the docuemnt
  // has never been created in the database.
  getSnapshot(
    collection: string,
    id: string,
    fields: unknown,
    options: unknown,
    callback: Callback<ShareDB.Snapshot>
  ) {
    const query = this.db.execute<{
      version: number
      data: unknown
      doc_type: string
    }>(sql`SELECT version, data, doc_type
      FROM snapshots
      WHERE collection = ${collection} AND doc_id = ${id} LIMIT 1`)

    query
      .then((res) => {
        const rows = queryRows(res)
        if (rows.length) {
          const row = rows[0]
          const snapshot: ShareDB.Snapshot = {
            id,
            v: row.version,
            type: row.doc_type,
            data: parseJsonColumn(row.data),
            m: null
          }

          callback(null, snapshot)
        } else {
          const snapshot: ShareDB.Snapshot = {
            id,
            v: 0,
            type: null,
            data: undefined,
            m: null
          }

          callback(null, snapshot)
        }
      })
      .catch((err) => callback(err))
  }

  // Get operations between [from, to) noninclusively. (Ie, the range should
  // contain start but not end).
  //
  // If end is null, this function should return all operations from start onwards.
  //
  // The operations that getOps returns don't need to have a version: field.
  // The version will be inferred from the parameters if it is missing.
  //
  // Callback should be called as callback(error, [list of ops]);
  getOps(
    collection: string,
    id: string,
    from: number,
    to: number,
    options: unknown,
    callback: Callback<Operation[]>
  ) {
    const query = this.db.execute<OpsRow>(sql`SELECT version, operation
      FROM ops
      WHERE collection = ${collection} AND doc_id = ${id} AND version > ${from}
      ${to || to === 0 ? sql`AND version <= ${to}` : sql``}
      ORDER BY version`)

    query
      .then((res) => {
        callback(
          null,
          queryRows(res).map((row) => parseJsonColumn<Operation>(row.operation))
        )
      })
      .catch((err) => callback(err))
  }
}
