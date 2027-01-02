import { setContext, getContext } from 'svelte'

import ReconnectingWebSocket from 'reconnecting-websocket'

import Client from 'sharedb-client-browser/dist/sharedb-client-umd.cjs'

import { throttle } from 'lodash-es'
import { type as json1Type, insertOp, replaceOp, removeOp } from 'ot-json1'

import { generateId } from '@allmaps/id'

import {
  parseOperations,
  isInsertInstruction,
  isRemoveInstruction,
  isReplaceInstruction
} from '$lib/shared/json1-operations.js'
import {
  getCompleteGcps,
  getIncompleteGcps,
  toDbMap3s,
  isGcpComplete
} from '$lib/shared/maps.js'
import { getTransformationGcpMinimum } from '$lib/shared/analyze.js'

import { MapsEvents } from '$lib/shared/maps-events.js'

import { MapsEventTarget } from '$lib/shared/maps-events.js'

import type { Error as ShareDBError } from 'sharedb-client-browser/dist/sharedb-client-umd.cjs'

import type { SourceState } from '$lib/state/source.svelte'
import type { ErrorState } from '$lib/state/error.svelte'
import type { MapsHistoryState } from '$lib/state/maps-history.svelte'

import type { Point } from '$lib/types/shared.js'
import type {
  ResourceMask,
  DbMaps,
  DbGcp3,
  DbMap3,
  DbMaps3,
  DbTransformation,
  DbProjection,
  DbGcps3
} from '$lib/types/maps.js'
import type {
  InsertMap,
  RemoveMap,
  ReplaceGcps,
  ReplaceResourceMask,
  InsertResourceMaskPoint,
  ReplaceResourceMaskPoint,
  RemoveResourceMaskPoint,
  InsertGcp,
  ReplaceGcp,
  RemoveGcp,
  SetTransformation,
  SetResourceCrs
} from '$lib/types/events.js'

const MAPS_KEY = Symbol('maps')

export class MapsState extends MapsEventTarget {
  #rws: ReconnectingWebSocket
  #connection: Client.Connection

  #doc: ReturnType<Client.Connection['get']> | undefined

  // TODO: also keep transformer for each map!
  // Or, use WarpedMap class
  #maps = $state.raw<DbMaps3 | undefined>()
  #legacyDocument = false
  #mapsCount = $derived(this.#maps ? Object.keys(this.#maps).length : 0)

  #connecting = $state(false)
  #connected = $state(false)

  #sourceState: SourceState
  #connectedImageId = $state<string>()

  #errorState: ErrorState
  #mapsHistoryState: MapsHistoryState

  #activeMapId = $state<string>()
  #activeGcpIdPerMap = $state<Record<string, string>>({})

  #activeMap = $derived.by(() => {
    if (this.#maps && this.#activeMapId) {
      return this.#maps[this.#activeMapId]
    }
  })

  // Building Allmaps Editor on Render.com leads to this error:
  //   Cannot assign to derived state:
  //   this.activeGcpId = gcp.id;
  // Maybe this is caused by this bug:
  //   https://github.com/sveltejs/svelte/issues/15273
  // For now, rename private property.
  // TODO: When bug is fixed, update Svelte and rename property.
  #_activeGcpId = $derived.by(() => {
    if (this.#activeMapId) {
      const gcpId = this.#activeGcpIdPerMap[this.#activeMapId]
      if (gcpId && this.#isGcpIdValidForMapId(this.#activeMapId, gcpId)) {
        return gcpId
      }
    }
  })

  #activeGcp = $derived.by(() => {
    if (this.#maps && this.#activeMapId && this.#_activeGcpId) {
      return this.#maps[this.#activeMapId].gcps[this.#_activeGcpId]
    }
  })

  #incompleteGcps = $derived.by(() => {
    if (this.activeMap) {
      return getIncompleteGcps(this.activeMap)
    }

    return []
  })

  #throttledConnectToImageId = throttle(this.#connectToImageId, 1000, {
    // leading: true,
    // trailing: true
  })

  constructor(
    apiWsUrl: string,
    sourceState: SourceState,
    errorState: ErrorState,
    mapsHistoryState: MapsHistoryState
  ) {
    super()

    this.#sourceState = sourceState
    this.#errorState = errorState
    this.#mapsHistoryState = mapsHistoryState

    this.#rws = new ReconnectingWebSocket(apiWsUrl, [], {
      maxEnqueuedMessages: 0
    })

    Client.types.register(json1Type)

    // @ts-expect-error incorrect types
    this.#connection = new Client.Connection(this.#rws)

    $effect(() => {
      if (
        sourceState.activeImage &&
        !sourceState.activeImage.embedded &&
        sourceState.activeImageId &&
        this.#connectedImageId !== sourceState.activeImageId
      ) {
        if (!this.#connecting) {
          this.#connected = false
          this.#connecting = true
          this.#throttledConnectToImageId(sourceState.activeImageId)
        }
      }
    })
  }

  #connectToImageId(imageId: string) {
    if (this.#doc) {
      if (this.connectedImageId) {
        const maps = $state.snapshot(this.#sortedMaps) as DbMap3[]
        this.#mapsHistoryState.saveMapsForImageId(this.connectedImageId, maps)
      }

      this.#doc.off('op', this.#handleOperation.bind(this))

      this.#doc.destroy(() => {
        this.#setDoc(imageId)
      })
    } else {
      this.#setDoc(imageId)
    }
  }

  async #setDoc(imageId: string) {
    this.#connectedImageId = imageId
    const allmapsImageId = await generateId(imageId)

    this.#doc = this.#connection.get('images', allmapsImageId)

    this.#doc.submitSource = true
    this.#doc.subscribe(this.#handleSnapshot.bind(this))
    this.#doc.on('op', this.#handleOperation.bind(this))
  }

  #handleSnapshot(err: ShareDBError) {
    this.#connecting = false
    if (err) {
      console.error('ShareDB error:', err)
      return
    }

    if (!this.#doc) {
      return
    }

    if (!this.#doc.type) {
      this.#doc.create({}, json1Type.name)
    }

    // TODO: use Zod to validate the data
    const maps = this.#doc.data as unknown as DbMaps

    try {
      const maps3 = toDbMap3s(maps)

      this.#legacyDocument = Object.values(maps).some(
        (map) => map.version !== 3
      )

      this.#maps = maps3
      this.#activeMapId = this.#maps ? Object.keys(this.#maps)[0] : undefined
      this.#activeGcpIdPerMap = {}

      this.#connected = true
    } catch (err) {
      this.#errorState.error = err
    }
  }

  #handleOperation(op: unknown, localOperation: boolean) {
    if (op && this.#doc) {
      this.#maps = this.#doc.data

      const operations = parseOperations(op)

      for (const { mapId, type, key, instruction } of operations) {
        if (type === 'map') {
          if (isInsertInstruction(instruction)) {
            // TODO: convert to DbMap2!
            // const map = instruction.i as DbMap
            const map = instruction.i as DbMap3

            const detail = {
              mapId,
              map,
              localOperation
            }

            this.dispatchEvent(
              new CustomEvent<InsertMap>(MapsEvents.INSERT_MAP, { detail })
            )
          } else if (isRemoveInstruction(instruction)) {
            const detail = {
              mapId,
              localOperation
            }

            this.dispatchEvent(
              new CustomEvent<RemoveMap>(MapsEvents.REMOVE_MAP, { detail })
            )
          }
        } else if (type === 'resourceMask') {
          const index = key

          if (index === undefined) {
            // When index is not defined, tHe whole mask is replaced
            // with a replace operation.
            if (isReplaceInstruction(instruction)) {
              // TODO: use Zod to validate the data
              const resourceMask = instruction.i as ResourceMask

              const detail = {
                mapId,
                resourceMask,
                localOperation
              }

              this.dispatchEvent(
                new CustomEvent<ReplaceResourceMask>(
                  MapsEvents.REPLACE_RESOURCE_MASK,
                  { detail }
                )
              )
            } else {
              throw new Error(
                'Resource masks can only be replaced as a whole, not removed or inserted'
              )
            }
          } else if (typeof index !== 'number') {
            throw new Error('Resource mask point index must be a number')
          } else if (isInsertInstruction(instruction)) {
            // TODO: use Zod to validate the data
            const point = instruction.i as Point

            const detail = {
              mapId,
              index,
              point,
              localOperation
            }

            this.dispatchEvent(
              new CustomEvent<InsertResourceMaskPoint>(
                MapsEvents.INSERT_RESOURCE_MASK_POINT,
                {
                  detail
                }
              )
            )
          } else if (isReplaceInstruction(instruction)) {
            // TODO: use Zod to validate the data
            const point = instruction.i as Point

            const detail = {
              mapId,
              index,
              point,
              localOperation
            }

            this.dispatchEvent(
              new CustomEvent<ReplaceResourceMaskPoint>(
                MapsEvents.REPLACE_RESOURCE_MASK_POINT,
                {
                  detail
                }
              )
            )
          } else if (isRemoveInstruction(instruction)) {
            const detail = {
              mapId,
              index,
              localOperation
            }

            this.dispatchEvent(
              new CustomEvent<RemoveResourceMaskPoint>(
                MapsEvents.REMOVE_RESOURCE_MASK_POINT,
                {
                  detail
                }
              )
            )
          } else {
            throw new Error('Invalid resource mask instruction')
          }
        } else if (type === 'gcps') {
          const gcpId = key

          if (gcpId === undefined) {
            // When index is not defined, tHe whole mask is replaced
            // with a replace operation.
            if (isReplaceInstruction(instruction)) {
              // TODO: use Zod to validate the data
              const gcps = instruction.i as DbGcps3
              const gcpList = Object.values(gcps)

              const detail = {
                mapId,
                gcps: gcpList,
                localOperation
              }

              this.dispatchEvent(
                new CustomEvent<ReplaceGcps>(MapsEvents.REPLACE_GCPS, {
                  detail
                })
              )
            } else {
              throw new Error(
                'GCPs can only be replaced as a whole, not removed or inserted'
              )
            }
          } else if (typeof gcpId !== 'string') {
            throw new Error('GCP ID must be a string')
          } else if (isInsertInstruction(instruction)) {
            // TODO: use Zod to validate the data
            const gcp = instruction.i as DbGcp3

            const detail = {
              mapId,
              gcpId,
              gcp,
              localOperation
            }

            this.dispatchEvent(
              new CustomEvent<InsertGcp>(MapsEvents.INSERT_GCP, { detail })
            )
          } else if (isReplaceInstruction(instruction)) {
            // TODO: use Zod to validate the data
            const gcp = instruction.i as DbGcp3

            const detail = {
              mapId,
              gcpId,
              gcp,
              localOperation
            }

            this.dispatchEvent(
              new CustomEvent<ReplaceGcp>(MapsEvents.REPLACE_GCP, { detail })
            )
          } else if (isRemoveInstruction(instruction)) {
            const detail = {
              mapId,
              gcpId,
              localOperation
            }

            this.dispatchEvent(
              new CustomEvent<RemoveGcp>(MapsEvents.REMOVE_GCP, { detail })
            )
          }
        } else if (type === 'transformation') {
          let transformation: DbTransformation | undefined

          if ('i' in instruction) {
            // TODO: use Zod to validate the data
            transformation = instruction.i as DbTransformation
          }

          const detail = {
            mapId,
            transformation,
            localOperation
          }

          this.dispatchEvent(
            new CustomEvent<SetTransformation>(MapsEvents.SET_TRANSFORMATION, {
              detail
            })
          )
        } else if (type === 'resourceCrs') {
          let resourceCrs: DbProjection | undefined

          if ('i' in instruction) {
            // TODO: use Zod to validate the data
            resourceCrs = instruction.i as DbProjection
          }

          const detail = {
            mapId,
            resourceCrs,
            localOperation
          }

          this.dispatchEvent(
            new CustomEvent<SetResourceCrs>(MapsEvents.SET_RESOURCE_CRS, {
              detail
            })
          )
        }
      }
    }
  }

  #isMapIdValid(mapId?: string) {
    if (this.#maps && mapId && this.#connected) {
      return mapId in this.#maps
    }

    return false
  }

  #isGcpIdValidForMapId(mapId: string, gcpId: string) {
    if (this.#maps) {
      const map = this.#maps[mapId]

      if (map) {
        return gcpId in map.gcps
      }
    }

    return false
  }

  get #sortedMaps() {
    if (this.#maps) {
      return Object.values(this.#maps).toSorted((a, b) => {
        if (a.index !== undefined && b.index !== undefined) {
          return a.index - b.index
        }

        return 0
      })
    }

    return []
  }

  getMapById(mapId: string): DbMap3 | undefined {
    if (this.#maps) {
      return this.#maps[mapId]
    }
  }

  get activeMapId(): string | undefined {
    if (this.#activeMapId && this.#isMapIdValid(this.#activeMapId)) {
      return this.#activeMapId
    } else {
      const firstMapId = this.#maps ? Object.keys(this.#maps)[0] : undefined
      return firstMapId
    }
  }

  get mapsCountForActiveImage(): number {
    return this.#mapsCount
  }

  set activeMapId(mapId: string) {
    if (this.#isMapIdValid(mapId) && this.#activeMapId !== mapId) {
      this.#activeMapId = mapId
    }
  }

  get activeMap() {
    return this.connected ? this.#activeMap : undefined
  }

  get previousMapId() {
    if (this.#maps && this.activeMapId) {
      const mapIds = Object.keys(this.#maps)
      const currentIndex = mapIds.indexOf(this.activeMapId)

      if (currentIndex > 0) {
        return mapIds[currentIndex - 1]
      } else {
        return mapIds[mapIds.length - 1]
      }
    }
  }

  get nextMapId() {
    if (this.#maps && this.activeMapId) {
      const mapIds = Object.keys(this.#maps)
      const currentIndex = mapIds.indexOf(this.activeMapId)

      if (currentIndex < mapIds.length - 1) {
        return mapIds[currentIndex + 1]
      } else {
        return mapIds[0]
      }
    }
  }

  get activeGcpId(): string | undefined {
    return this.#_activeGcpId
  }

  set activeGcpId(gcpId: string) {
    if (this.#activeMapId) {
      this.#activeGcpIdPerMap[this.#activeMapId] = gcpId
    }
  }

  get activeGcp() {
    return this.#activeGcp
  }

  get incompleteGcps() {
    return this.#incompleteGcps
  }

  get canSyncViews() {
    const map = this.activeMap
    return (
      !!map &&
      getCompleteGcps(map).length >=
        getTransformationGcpMinimum(map.transformation)
    )
  }

  disconnect() {
    if (this.#doc) {
      this.#doc.removeListener('op', this.#handleOperation.bind(this))
      this.#doc.destroy()
    }

    this.#rws.close()
  }

  #submitEdit(op: ReturnType<typeof insertOp>) {
    if (
      !this.#doc ||
      this.#connectedImageId !== this.#sourceState.activeImageId
    )
      return
    if (this.#legacyDocument) {
      this.#legacyDocument = false
      const maps = this.#doc.data as unknown as DbMaps
      for (const [id, map] of Object.entries(toDbMap3s(maps))) {
        if (maps[id].version !== 3)
          this.#doc.submitOp(replaceOp([id], true, map))
      }
    }
    this.#doc.submitOp(op, { source: this.#sourceState.editedSources })
  }

  insertMap({ mapId, map }: InsertMap) {
    if (!this.connected || !this.#doc || this.#doc.id !== map.resource.id) {
      return
    }

    this.#submitEdit(insertOp([mapId], structuredClone(map)))
    this.activeMapId = mapId
  }

  removeMap({ mapId }: RemoveMap) {
    if (!this.#doc || !this.#maps || !(mapId in this.#maps)) {
      return
    }

    this.#submitEdit(removeOp([mapId]))
  }

  replaceResourceMask({ mapId, resourceMask }: ReplaceResourceMask) {
    if (!this.#doc || !this.#maps || !(mapId in this.#maps)) {
      return
    }

    this.#submitEdit(replaceOp([mapId, 'resourceMask'], true, resourceMask))
    this.activeMapId = mapId
  }

  replaceGcps({ mapId, gcps }: ReplaceGcps) {
    if (!this.#doc || !this.#maps || !(mapId in this.#maps)) {
      return
    }

    const dbGcps = Object.fromEntries(gcps.map((gcp) => [gcp.id, gcp]))
    this.#submitEdit(replaceOp([mapId, 'gcps'], true, dbGcps))
    this.activeMapId = mapId
  }

  insertResourceMaskPoint({ mapId, index, point }: ReplaceResourceMaskPoint) {
    if (!this.#doc || !this.#maps || !(mapId in this.#maps)) {
      return
    }

    this.#submitEdit(insertOp([mapId, 'resourceMask', index], point))
    this.activeMapId = mapId
  }

  replaceResourceMaskPoint({ mapId, index, point }: ReplaceResourceMaskPoint) {
    if (!this.#doc || !this.#maps || !(mapId in this.#maps)) {
      return
    }

    this.#submitEdit(replaceOp([mapId, 'resourceMask', index], true, point))
    this.activeMapId = mapId
  }

  removeResourceMaskPoint({ mapId, index }: RemoveResourceMaskPoint) {
    if (!this.#doc || !this.#maps || !(mapId in this.#maps)) {
      return
    }

    this.#submitEdit(removeOp([mapId, 'resourceMask', index], false))
    this.activeMapId = mapId
  }

  insertGcp({ mapId, gcp }: InsertGcp) {
    if (!this.#doc || !this.#maps || !(mapId in this.#maps)) {
      return
    }

    this.#submitEdit(insertOp([mapId, 'gcps', gcp.id], gcp))
    this.activeMapId = mapId

    // Only set new GCP active when last GCP is complete
    if (this.activeGcp && isGcpComplete(this.activeGcp)) {
      this.activeGcpId = gcp.id
    }
  }

  replaceGcp({ mapId, gcp }: ReplaceGcp) {
    if (!this.#doc || !this.#maps || !(mapId in this.#maps)) {
      return
    }

    this.#submitEdit(replaceOp([mapId, 'gcps', gcp.id], true, gcp))
    this.activeMapId = mapId
    this.activeGcpId = gcp.id
  }

  removeGcp({ mapId, gcpId }: RemoveGcp) {
    if (!this.#doc || !this.#maps || !(mapId in this.#maps)) {
      return
    }

    this.#submitEdit(removeOp([mapId, 'gcps', gcpId], false))
    this.activeMapId = mapId
  }

  setTransformation({ mapId, transformation }: SetTransformation) {
    if (!this.#doc || !this.#maps || !(mapId in this.#maps)) {
      return
    }

    const map = this.#maps[mapId]

    if (transformation) {
      if (map.transformation) {
        if (map.transformation !== transformation) {
          this.#submitEdit(
            replaceOp([mapId, 'transformation'], true, transformation)
          )
        }
      } else {
        this.#submitEdit(insertOp([mapId, 'transformation'], transformation))
      }
    } else if (map.transformation) {
      this.#submitEdit(removeOp([mapId, 'transformation'], false))
    }
  }

  setResourceCrs({ mapId, resourceCrs }: SetResourceCrs) {
    if (!this.#doc || !this.#maps || !(mapId in this.#maps)) {
      return
    }

    const map = this.#maps[mapId]

    if (resourceCrs) {
      if (map.resourceCrs) {
        if (map.resourceCrs.id !== resourceCrs.id) {
          this.#submitEdit(replaceOp([mapId, 'resourceCrs'], true, resourceCrs))
        }
      } else {
        this.#submitEdit(insertOp([mapId, 'resourceCrs'], resourceCrs))
      }
    } else if (map.resourceCrs) {
      this.#submitEdit(removeOp([mapId, 'resourceCrs'], false))
    }
  }

  get connected() {
    return (
      this.#connected &&
      !this.#sourceState.activeImage?.embedded &&
      this.#connectedImageId === this.#sourceState.activeImageId
    )
  }

  get maps(): DbMap3[] {
    if (this.#connected) {
      return this.#sortedMaps
    }

    return []
  }

  get connectedImageId() {
    return this.#connectedImageId
  }

  get mapsCount() {
    return this.maps.length
  }
}

export function setMapsState(
  apiWsUrl: string,
  sourceState: SourceState,
  errorState: ErrorState,
  mapsHistoryState: MapsHistoryState
) {
  return setContext(
    MAPS_KEY,
    new MapsState(apiWsUrl, sourceState, errorState, mapsHistoryState)
  )
}

export function getMapsState() {
  const mapsState = getContext<ReturnType<typeof setMapsState>>(MAPS_KEY)

  if (!mapsState) {
    throw new Error('MapsState is not set')
  }

  return mapsState
}
