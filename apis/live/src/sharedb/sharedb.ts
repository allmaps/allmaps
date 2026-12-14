import { refreshMapColorInputs } from '@allmaps/api-shared/map-processes'
import {
  missingThumbnails,
  canonicalImageId,
  lockImageIds,
  getSavedImageResource
} from '@allmaps/api-shared/db'
import ShareDB from 'sharedb'
import WebSocketJSONStream from '@teamwork/websocket-json-stream'
import json1 from 'ot-json1'
import jsondiff from 'json0-ot-diff'
import diffMatchPatch from 'diff-match-patch'
import { groupBy } from 'ramda'
import { debounce } from 'lodash-es'
import { debuglog } from 'node:util'

import { sql, eq, and, or } from 'drizzle-orm'

import { generateId, generateChecksum } from '@allmaps/id'
import { schema } from '@allmaps/db/schema'
import { dbMapToDbMap3, toDbMap3 } from '@allmaps/api-shared'
import { computeGeoMask, geoMaskGeometry } from '../shared/geo-mask.ts'
import { isResourceMaskValid } from '../shared/validate.ts'
import ShareDbPostgresDb from './postgres.ts'

import {
  DbMap3Schema,
  DbMaps3Schema,
  DbImageDocumentSchema,
  getImageDocumentMaps,
  getImageDocumentContainsMaps
} from '@allmaps/db/maps'

import type { ProcessingLane } from '@allmaps/api-shared/processing'
import type { Polygon } from 'geojson'
import type { PublishEdit } from '../saved-edit.ts'
import type { WebSocket } from 'ws'
import type { GeoreferencedMap } from '@allmaps/annotation'
import type { DebouncedFunc } from 'lodash-es'

import type { Db, DbMaps, DbMaps3 } from '@allmaps/db'

ShareDB.types.register(json1.type)

const debug = debuglog('allmaps:sharedb')

type PublishProcessing = (
  imageId: string,
  lane: ProcessingLane
) => Promise<void>

type PersistEntry = {
  debouncedPersist: DebouncedFunc<() => Promise<void>>
  persisting: Promise<void>
  idleTimer: ReturnType<typeof setTimeout>
}

function isEditedImage(snapshot: ShareDB.Snapshot) {
  const maps = DbMaps3Schema.safeParse(snapshot.data)
  // Removing the last map also leaves a valid, empty editing document.
  return (
    maps.success &&
    Object.values(maps.data).every((map) => map.resource.id === snapshot.id)
  )
}

export default class AllmapsShareDB {
  db: Db
  private readonly queueAnalysis?: PublishProcessing
  private readonly queueThumbnail?: PublishProcessing
  shareDb: ShareDB
  connection: ReturnType<ShareDB['connect']>
  private readonly importConnection: ReturnType<ShareDB['connect']>
  latestSnapshotByImageId = new Map<
    string,
    { snapshot: ShareDB.Snapshot; lane: ProcessingLane }
  >()
  persistEntries = new Map<string, PersistEntry>()
  private readonly pendingImports = new Set<Promise<void>>()
  private readonly pendingPublications = new Set<Promise<void>>()
  commitsReceived = 0
  persistExecutions = 0
  persistErrors = 0
  pendingSubmissions = new Set<unknown>()

  // - SNAPSHOT_DEBOUNCE_MS: how long to wait after the latest commit before persisting.
  //     - New commits reset this timer.
  //     - Effect: collapses rapid bursts into one write at the end.
  // - SNAPSHOT_MAX_WAIT_MS: upper bound during continuous edits.
  //     - Even if commits keep coming (so debounce keeps resetting), a persist is forced at least once every MAX_WAIT_MS.
  //     - Effect: limits data-loss window and ensures periodic durability.
  // - SNAPSHOT_IDLE_TTL_MS: how long an image’s debounce entry stays in memory after inactivity.
  //     - When it expires, code flushes pending work, cancels the debouncer, and removes map entries.
  //     - Effect: bounds memory usage and cleans up stale per-image state.

  readonly SNAPSHOT_DEBOUNCE_MS = 5 /* seconds */ * 1000
  readonly SNAPSHOT_MAX_WAIT_MS = 10 /* seconds */ * 1000
  readonly SNAPSHOT_IDLE_TTL_MS = 2 /* minutes */ * 60 * 1000

  constructor(
    postgresContext: { db: Db },
    queueThumbnail?: PublishProcessing,
    publishEdit?: PublishEdit,
    queueAnalysis?: PublishProcessing
  ) {
    this.db = postgresContext.db
    this.queueAnalysis = queueAnalysis
    this.queueThumbnail = queueThumbnail

    const shareDbPostgresDb = new ShareDbPostgresDb(postgresContext)

    this.shareDb = new ShareDB({ db: shareDbPostgresDb })
    this.connection = this.shareDb.connect()
    // Keep POST imports isolated from simultaneous PATCH and Editor writes.
    this.importConnection = this.shareDb.connect()
    this.importConnection.agent!.custom.bulkImport = true

    this.shareDb.use('submit', (context, callback) => {
      if (context.agent.custom.onlyIfEmpty)
        context.options = { ...context.options, onlyIfEmpty: true }
      this.pendingSubmissions.add(context)
      callback()
    })
    this.shareDb.on('submitRequestEnd', (_error, request) => {
      this.pendingSubmissions.delete(request)
    })

    this.shareDb.use('commit', (context, callback) => {
      if (context.collection !== 'images') return callback()
      void this.validateSnapshot(context.snapshot).then(
        () => callback(),
        (error) => callback(error)
      )
    })
    // A competing migration can win the database write after commit middleware runs.
    this.shareDb.use(
      'afterWrite',
      ({ snapshot, op, extra, agent, collection }, next) => {
        // Editor initializes an empty ShareDB document on subscription.
        // Opening that document must not materialize maps or start processors.
        if (
          collection === 'images' &&
          snapshot &&
          !(
            'create' in op &&
            !agent.stream.isServer &&
            Object.keys(snapshot.data ?? {}).length === 0
          )
        ) {
          this.onWrite(
            snapshot,
            agent.custom.bulkImport ? 'bulk' : 'interactive'
          )
        }
        // ShareDB has committed the edit. Document creates and automatic schema
        // upgrades carry no Editor source and do not request an import.
        if (
          publishEdit &&
          snapshot &&
          collection === 'images' &&
          'op' in op &&
          Array.isArray(op.op) &&
          op.op.length > 0 &&
          extra?.source?.image
        ) {
          const key = JSON.stringify([snapshot.id, extra.source])
          if (agent.custom.lastImport !== key && isEditedImage(snapshot)) {
            agent.custom.lastImport = key
            const job = publishEdit(snapshot.id, extra.source).catch(
              (error) => {
                if (agent.custom.lastImport === key)
                  delete agent.custom.lastImport
                console.error('Failed to request saved Editor sources', error)
              }
            )
            this.pendingImports.add(job)
            void job.finally(() => this.pendingImports.delete(job))
          }
        }
        next()
      }
    )
  }

  private async validateSnapshot(snapshot: ShareDB.Snapshot | null) {
    if (!snapshot?.type) return
    const document = DbImageDocumentSchema.parse(snapshot.data)
    if (getImageDocumentContainsMaps(document) === false) {
      const image = await this.db.query.images.findFirst({
        columns: { id: true },
        where: { id: snapshot.id }
      })
      if (!image) {
        throw new Error(
          'Register the IIIF image before marking it as containing no maps'
        )
      }
    }
  }

  private onWrite(snapshot: ShareDB.Snapshot | null, lane: ProcessingLane) {
    console.log(
      'Received ShareDB commit for document',
      snapshot ? snapshot.id : null
    )
    if (!snapshot) {
      return
    }

    this.commitsReceived += 1
    this.latestSnapshotByImageId.set(snapshot.id, {
      snapshot: structuredClone(snapshot),
      lane
    })

    const persistEntry = this.getOrCreatePersistEntry(snapshot.id)
    persistEntry.debouncedPersist()

    this.logSnapshotMetrics()
  }

  private getOrCreatePersistEntry(imageId: string) {
    let persistEntry = this.persistEntries.get(imageId)

    if (!persistEntry) {
      const entry: PersistEntry = {
        persisting: Promise.resolve(),
        debouncedPersist: debounce(
          () => {
            const latestSnapshot = this.latestSnapshotByImageId.get(imageId)

            if (!latestSnapshot) {
              return entry.persisting
            }

            // Serialize projections so an older transaction cannot finish last.
            entry.persisting = entry.persisting.then(async () => {
              try {
                await this.processSnapshot(
                  latestSnapshot.snapshot,
                  latestSnapshot.lane
                )
                this.persistExecutions += 1
              } catch (err) {
                this.persistErrors += 1
                console.error(
                  'Failed to persist debounced ShareDB snapshot for document',
                  imageId,
                  err
                )
              }
            })
            return entry.persisting
          },
          this.SNAPSHOT_DEBOUNCE_MS,
          {
            trailing: true,
            leading: false,
            maxWait: this.SNAPSHOT_MAX_WAIT_MS
          }
        ),
        idleTimer: setTimeout(() => {
          void this.cleanupPersistEntry(imageId)
        }, this.SNAPSHOT_IDLE_TTL_MS)
      }
      persistEntry = entry
      this.persistEntries.set(imageId, persistEntry)
    }

    this.resetIdleTimer(imageId, persistEntry)

    return persistEntry
  }

  private resetIdleTimer(imageId: string, persistEntry: PersistEntry) {
    clearTimeout(persistEntry.idleTimer)
    persistEntry.idleTimer = setTimeout(() => {
      void this.cleanupPersistEntry(imageId)
    }, this.SNAPSHOT_IDLE_TTL_MS)
  }

  private async cleanupPersistEntry(imageId: string) {
    const persistEntry = this.persistEntries.get(imageId)

    if (!persistEntry) {
      return
    }

    clearTimeout(persistEntry.idleTimer)

    try {
      let snapshot
      do {
        snapshot = this.latestSnapshotByImageId.get(imageId)
        await Promise.resolve(persistEntry.debouncedPersist.flush())
        await persistEntry.persisting
      } while (
        this.persistEntries.get(imageId) === persistEntry &&
        this.latestSnapshotByImageId.get(imageId) !== snapshot
      )
    } catch (err) {
      this.persistErrors += 1
      console.error(
        'Failed to flush debounced snapshot for document',
        imageId,
        err
      )
    }

    if (this.persistEntries.get(imageId) !== persistEntry) return
    clearTimeout(persistEntry.idleTimer)
    persistEntry.debouncedPersist.cancel()
    this.persistEntries.delete(imageId)
    this.latestSnapshotByImageId.delete(imageId)
  }

  async flushPendingSnapshots() {
    const imageIds = [...this.persistEntries.keys()]
    await Promise.all(
      imageIds.map((imageId) => this.cleanupPersistEntry(imageId))
    )
    await Promise.all(this.pendingPublications)

    this.logSnapshotMetrics(true)
  }

  async close() {
    // The runner first stops HTTP and WebSocket input. Finish submissions that
    // were already accepted before flushing their debounced SQL snapshots.
    while (this.pendingSubmissions.size) {
      await new Promise<void>((resolve) => {
        this.shareDb.once('submitRequestEnd', () => resolve())
      })
    }
    await Promise.all(this.pendingImports)
    await this.flushPendingSnapshots()

    await new Promise<void>((resolve, reject) => {
      this.shareDb.close((err) => {
        if (err) {
          reject(err)
          return
        }

        resolve()
      })
    })
  }

  private logSnapshotMetrics(force = false) {
    if (!force && this.commitsReceived % 100 !== 0) {
      return
    }

    debug('ShareDB snapshot persistence metrics', {
      commitsReceived: this.commitsReceived,
      persistExecutions: this.persistExecutions,
      persistErrors: this.persistErrors,
      activeDebouncers: this.persistEntries.size
    })
  }

  private async processSnapshot(
    snapshot: ShareDB.Snapshot | null,
    lane: ProcessingLane
  ) {
    if (!snapshot) {
      return
    }

    console.log('Processing ShareDB snapshot for document', snapshot.id)

    const document = DbImageDocumentSchema.parse(snapshot.data)
    const dbMaps = getImageDocumentMaps(document)
    const containsMaps = getImageDocumentContainsMaps(document)

    const dbMaps3 = Object.values(dbMaps).map((map) => dbMapToDbMap3(map))
    const firstDbMap3 = dbMaps3[0]

    const imageId = snapshot.id
    const version = snapshot.v

    const imageChecksum = await generateChecksum(snapshot.data)

    const saved = await this.db.transaction(async (tx) => {
      await lockImageIds(tx, [imageId])
      if ((await canonicalImageId(tx, imageId)) !== imageId) return
      // An alias promotion can populate an empty document while its initial
      // Editor snapshot is still waiting in the persistence debounce.
      if (!firstDbMap3 && version === 1) {
        const { snapshots } = schema
        const [current] = await tx
          .select({ version: snapshots.version })
          .from(snapshots)
          .where(
            and(
              eq(snapshots.collection, 'images'),
              eq(snapshots.docId, imageId)
            )
          )
        if (current && current.version > version) return
      }
      // A saved editor change republishes the whole image, including siblings.
      if (firstDbMap3) {
        await tx
          .insert(schema.images)
          .values({
            id: imageId,
            uri: firstDbMap3.resource.uri,
            containsMaps,
            width: firstDbMap3.resource.width || 0,
            height: firstDbMap3.resource.height || 0
          })
          .onConflictDoUpdate({
            target: schema.images.id,
            set: { archived: false, containsMaps }
          })
      } else {
        await tx
          .update(schema.images)
          .set({ archived: false, containsMaps })
          .where(eq(schema.images.id, imageId))
      }

      // Clear archive flags on every version and replace the current maps,
      // including when the editor removes the image's last map.
      await tx
        .update(schema.maps)
        .set({ latest: false, archived: false })
        .where(
          and(
            eq(schema.maps.imageId, imageId),
            or(eq(schema.maps.latest, true), eq(schema.maps.archived, true))
          )
        )

      // Then, insert new maps
      for (const unvalidatedMap of dbMaps3) {
        const map = DbMap3Schema.parse(unvalidatedMap)
        const checksum = await generateChecksum(map)

        const mapId = map.id

        const resourceMask = [...map.resourceMask, map.resourceMask[0]]

        let geoMask: Polygon | null = null

        try {
          geoMask = computeGeoMask(map)
        } catch (err) {
          console.error('Failed to transform resource mask to geo mask', err)
        }

        const wktResourceMask = isResourceMaskValid(map)
          ? `POLYGON((${resourceMask.map((p) => `${p[0]} ${p[1]}`).join(',')}))`
          : null

        const resourceMaskSql = wktResourceMask
          ? sql`ST_PolygonFromText(${wktResourceMask})`
          : null
        const geoMaskSql = geoMask ? geoMaskGeometry(geoMask) : null

        await tx
          .insert(schema.maps)
          .values({
            id: mapId,
            imageId,
            map,
            version,
            checksum,
            imageChecksum,
            resourceMask: resourceMaskSql,
            geoMask: geoMaskSql
          })
          .onConflictDoUpdate({
            target: [
              schema.maps.id,
              schema.maps.imageId,
              schema.maps.checksum,
              schema.maps.version
            ],
            set: {
              updatedAt: sql`NOW()`,
              latest: true,
              imageChecksum,
              checksum,
              resourceMask: resourceMaskSql,
              geoMask: geoMaskSql
            }
          })
      }
      return { colorsChanged: await refreshMapColorInputs(tx, imageId) }
    })
    if (!saved) return

    // Keep network waits out of the per-image SQL chain. Explicit flushes and
    // shutdown still wait for all publications started by the saved snapshots.
    const { queueAnalysis, queueThumbnail } = this
    if (queueAnalysis) {
      this.publish(imageId, 'map analysis', () => queueAnalysis(imageId, lane))
    }
    if (queueThumbnail) {
      this.publish(imageId, 'thumbnails', async () => {
        const missing = await missingThumbnails(this.db, 'image', imageId)
        if (missing.length || saved.colorsChanged)
          await queueThumbnail(imageId, lane)
      })
    }
  }

  private publish(imageId: string, task: string, send: () => Promise<void>) {
    const job = Promise.resolve()
      .then(send)
      .catch((error) => {
        console.error(`Failed to queue ${task} for image`, imageId, error)
      })
    this.pendingPublications.add(job)
    void job.finally(() => this.pendingPublications.delete(job))
  }

  onWebSocketConnection(ws: WebSocket) {
    const stream = new WebSocketJSONStream(ws)
    this.shareDb.listen(stream)
  }

  private saveDoc(imageId: string, dbMaps: DbMaps3) {
    return new Promise((resolve, reject) => {
      const doc = this.importConnection.get('images', imageId)
      doc.on('error', reject)

      doc.fetch(() => {
        console.log('Received image from ShareDB:', imageId)
        if (!doc.type) {
          doc.create({}, json1.type.name)
        }

        const ops = jsondiff(doc.data, dbMaps, diffMatchPatch, json1)
        if (ops && ops.length > 0) {
          console.log(`   Submitting ${ops.length} operations`)
          doc.submitOp(ops)
        } else {
          console.log('   Nothing to do...')
        }
        doc.destroy(resolve)
      })
    })
  }

  private async saveDocIfEmpty(
    imageId: string,
    dbMaps: DbMaps3
  ): Promise<boolean> {
    // Each import needs its own acknowledged snapshot, independent of concurrent
    // imports' optimistic edits to a cached ShareDB client document.
    const connection = this.shareDb.connect()
    connection.agent!.custom.bulkImport = true
    connection.agent!.custom.onlyIfEmpty = true
    const doc = connection.get('images', imageId)
    try {
      await new Promise<void>((resolve, reject) =>
        doc.fetch((error) => (error ? reject(error) : resolve()))
      )
      if (
        doc.type &&
        Object.keys(getImageDocumentMaps(DbImageDocumentSchema.parse(doc.data)))
          .length
      ) {
        // A retry after a lost response may find this exact upload already saved.
        return !jsondiff(doc.data, dbMaps, diffMatchPatch, json1)?.length
      }
      await new Promise<void>((resolve, reject) => {
        // A failed rollback fetch emits an error before the submission callback.
        doc.on('error', reject)
        const done = (error?: unknown) => (error ? reject(error) : resolve())
        if (!doc.type) return doc.create(dbMaps, json1.type.name, done)
        const ops = jsondiff(doc.data, dbMaps, diffMatchPatch, json1)
        if (ops.length) doc.submitOp(ops, {}, done)
        else resolve()
      })
      return true
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error) {
        if (error.code === 'IMAGE_ALREADY_HAS_MAPS') return false
        // Another writer may have created an empty document. Use a fresh
        // snapshot and let the database decide whether this import still fits.
        if (error.code === 'ERR_DOC_ALREADY_CREATED')
          return this.saveDocIfEmpty(imageId, dbMaps)
      }
      throw error
    } finally {
      connection.close()
    }
  }

  async saveMaps(maps: GeoreferencedMap[], onlyIfEmpty = false) {
    const result = []

    const resolved = await Promise.all(
      maps.map(async (map) => ({
        map: await this.resolveMap(map),
        submittedUri: map.resource.id
      }))
    )
    const mapsByImageUri = groupBy(({ map }) => map.resource.id, resolved)

    for (const [imageUri, mapsForImageUri] of Object.entries(mapsByImageUri)) {
      if (mapsForImageUri) {
        const imageId = await generateId(imageUri)
        const dbMaps: DbMaps3 = {}
        for (const { map } of mapsForImageUri) {
          const dbMap = await toDbMap3({ ...map, id: undefined })
          dbMaps[dbMap.id] = dbMap
        }

        if (onlyIfEmpty) {
          if (!(await this.saveDocIfEmpty(imageId, dbMaps))) continue
        } else await this.saveDoc(imageId, dbMaps)
        const responseImage = {
          ...(onlyIfEmpty && {
            submittedImageUris: [
              ...new Set(mapsForImageUri.map((entry) => entry.submittedUri))
            ]
          }),
          imageUri,
          imageId,
          mapIds: Object.values(dbMaps).map((map) => map.id)
        }

        result.push(responseImage)
      }
    }

    return result
  }

  private async resolveMap(map: GeoreferencedMap) {
    if (map.resource.type === 'Canvas') return map

    const resource = await getSavedImageResource(this.db, map.resource.id)
    return { ...map, resource: { ...map.resource, ...resource } }
  }

  async updateMap(mapId: string, map: GeoreferencedMap) {
    map = await this.resolveMap(map)
    // TODO: check map.id

    const imageId = await generateId(map.resource.id)

    const newMap = {
      ...map,
      id: mapId
    }

    const dbMap = await toDbMap3(newMap)

    return new Promise((resolve, reject) => {
      const doc = this.connection.get('images', imageId)
      doc.on('error', reject)

      doc.fetch(() => {
        if (!doc.type) {
          throw new Error(`No ShareDB document found for imageId ${imageId}`)
        }

        let dbMaps: DbMaps
        try {
          dbMaps = getImageDocumentMaps(DbImageDocumentSchema.parse(doc.data))
        } catch {
          throw new Error(`Invalid ShareDB document for imageId ${imageId}`)
        }

        dbMaps[mapId] = dbMap

        const ops = jsondiff(doc.data, dbMaps, diffMatchPatch, json1)
        if (ops && ops.length > 0) {
          console.log(`   Submitting ${ops.length} operations`)
          doc.submitOp(ops)
        } else {
          console.log('   Nothing to do...')
        }
        doc.destroy(() => resolve(newMap))
      })
    })
  }
}
