import { processMapAnalysis } from '@allmaps/api-shared/map-analysis'
import {
  enqueueMapColors,
  processMapColors
} from '@allmaps/api-shared/map-processes'
import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep
} from 'cloudflare:workers'
import { NonRetryableError } from 'cloudflare:workflows'
import { ResourceFetchError } from '@allmaps/stdlib'
import { getPgContext, type PgDb } from '@allmaps/db'
import { ResponseError } from '@allmaps/api-shared'
import {
  batchImportTasks,
  processingTaskSchema,
  type ProcessingTask
} from '@allmaps/api-shared/processing'
import {
  liveMapTarget,
  resolveMapImages,
  saveMapsToLive
} from '@allmaps/api-shared/map-imports'
import {
  missingThumbnails,
  uploadedMapManifestTasks
} from '@allmaps/api-shared/db'
import { getMetadataProcessors } from '@allmaps/iiif-inspector'
import { deriveMetadata, type MetadataPage } from './derive-metadata.js'
import { importResource } from './import-resource.js'
import { publishThumbnails } from '@allmaps/api-shared/thumbnails'

export class IiifProcessing extends WorkflowEntrypoint<Env, ProcessingTask> {
  private get thumbnailsEnabled() {
    return this.env.THUMBNAILS_ENABLED === 'true'
  }

  private databaseStep<T extends Rpc.Serializable<T>>(
    step: WorkflowStep,
    name: string,
    operation: (db: PgDb) => Promise<T>
  ) {
    return step.do(
      name,
      { retries: { limit: 4, delay: '10 seconds', backoff: 'exponential' } },
      async () => {
        const { db, close } = getPgContext(this.env.HYPERDRIVE.connectionString)
        try {
          return await operation(db)
        } catch (error) {
          if (
            (error instanceof ResponseError ||
              error instanceof ResourceFetchError) &&
            error.status !== undefined &&
            [400, 403, 404, 422].includes(error.status)
          )
            throw new NonRetryableError(error.message)
          throw error
        } finally {
          await close()
        }
      }
    )
  }

  private async processMetadata(
    step: WorkflowStep,
    resourceType: 'manifest' | 'image',
    id: string,
    kind?: 'year',
    firstPage: MetadataPage | null = null
  ) {
    const processPage = (page: MetadataPage | null) =>
      this.databaseStep(
        step,
        `Inspect metadata, canvas offset ${page?.offset ?? 0}`,
        (db) =>
          deriveMetadata(db, resourceType, id, page, {
            kind,
            shareLargeScan: !firstPage
          })
      )
    let nextPage = await processPage(firstPage)
    if (nextPage?.scanId) {
      await this.startManifestScan(step, id, nextPage.checksum, nextPage.scanId)
      return
    }
    while (nextPage) nextPage = await processPage(nextPage)
  }

  private startManifestScan(
    step: WorkflowStep,
    manifestId: string,
    checksum: string,
    scanId: string
  ) {
    const workflows = this.env.PROCESS
    return step.do('Join manifest scan', async () => {
      // A later submission can retry an exhausted scan. Concurrent callers
      // choose the same successor and Cloudflare admits only one instance.
      for (let attempt = 0; ; attempt++) {
        const id = attempt ? scanId + '-' + attempt : scanId
        const { errors } = await workflows.createBatch({
          instances: [
            {
              id,
              params: { type: 'scan-manifest', manifestId, checksum }
            }
          ]
        })
        if (!errors.length) return id
        if (errors[0].code !== 10405) throw new Error(errors[0].message)
        const existing = await workflows.get(id)
        const { status } = await existing.status()
        if (status !== 'errored' && status !== 'terminated') return id
      }
    })
  }

  async run(event: WorkflowEvent<ProcessingTask>, step: WorkflowStep) {
    const parsed = processingTaskSchema.safeParse(event.payload)
    if (!parsed.success)
      throw new NonRetryableError('Invalid IIIF processing message')
    const task = parsed.data
    if (task.type === 'map-analysis') {
      const { analyzeMap } = await import('./map-analysis.js')
      await this.databaseStep(step, 'Analyze map revision', (db) =>
        processMapAnalysis(db, task, analyzeMap)
      )
      return
    }
    if (task.type === 'replace-maps' || task.type === 'save-maps-if-empty') {
      await this.databaseStep(step, 'Resolve uploaded images', (db) =>
        resolveMapImages(db, task.maps)
      )
      const savedUris = await step.do('Save maps to Live', async () => {
        const target = liveMapTarget(this.env)
        if (task.type === 'save-maps-if-empty') {
          target.url += '/if-empty'
          const saved = await saveMapsToLive(target, task.maps)
          if (
            !Array.isArray(saved) ||
            !saved.every((uri) => typeof uri === 'string')
          )
            throw new Error('Expected saved image URIs from Live')
          return saved as string[]
        }
        await saveMapsToLive(target, task.maps)
        return null
      })
      const savedMaps = savedUris
        ? task.maps.filter((map) => savedUris.includes(map.resource.id))
        : task.maps
      if (!savedMaps.length) return
      await this.databaseStep(step, 'Queue parent manifests', async (db) => {
        const tasks = await uploadedMapManifestTasks(db, savedMaps)
        for (const batch of batchImportTasks(tasks))
          await this.env.IIIF_QUEUE.sendBatch(batch)
      })
      return
    }
    if (task.type === 'map-colors') {
      if (!this.thumbnailsEnabled) return
      const { thumbnailDetector } = await import('./map-colors.js')
      await this.databaseStep(step, 'Compute prominent colors', (db) =>
        processMapColors(db, task.imageId, task.maps, () =>
          thumbnailDetector(this.env.THUMBNAILS, task.imageId)
        )
      )
      return
    }
    if (task.type === 'thumbnail') {
      if (!this.thumbnailsEnabled) return
      const codecs = await import('./encode-thumbnails.js')
      await this.databaseStep(step, 'Publish thumbnails', (db) =>
        publishThumbnails(db, this.env.THUMBNAILS, codecs, task.imageId)
      )
      await this.databaseStep(step, 'Queue prominent colors', (db) =>
        enqueueMapColors(db, this.env.IIIF_QUEUE, task.imageId)
      )
      return
    }

    if (task.type === 'scan-manifest') {
      await this.processMetadata(step, 'manifest', task.manifestId, undefined, {
        offset: 0,
        checksum: task.checksum
      })
      return
    }

    if (task.type === 'metadata') {
      await this.processMetadata(step, 'manifest', task.manifestId, task.kind)
      return
    }

    const source = await this.databaseStep(
      step,
      'Verify and save source',
      (db) => importResource(db, task)
    )
    const { resourceType } = task
    if (resourceType === 'manifest' || getMetadataProcessors('image').length) {
      await this.processMetadata(step, resourceType, source.id)
    }
    if (this.thumbnailsEnabled) {
      const enqueuePage = (after: string) =>
        this.databaseStep(
          step,
          `Queue thumbnails after ${after || 'start'}`,
          async (db) => {
            const images = await missingThumbnails(
              db,
              resourceType,
              source.id,
              { after, limit: 100 }
            )
            if (images.length) {
              await this.env.IIIF_QUEUE.sendBatch(
                images.map(({ id }) => ({
                  body: { type: 'thumbnail', imageId: id },
                  contentType: 'json'
                }))
              )
            }
            return images.length === 100 ? images[images.length - 1].id : ''
          }
        )
      let after = await enqueuePage('')
      while (after) after = await enqueuePage(after)
    }
    return source
  }
}

export default {
  async queue(batch: MessageBatch<ProcessingTask>, env: Env) {
    const { errors } = await env.PROCESS.createBatch({
      instances: batch.messages.map((message) => ({
        id: message.id,
        params: message.body
      }))
    })
    // A redelivery can find the instance already running or completed.
    const failedIndices = new Set(
      errors.filter((error) => error.code !== 10405).map((error) => error.index)
    )
    for (const [index, message] of batch.messages.entries()) {
      if (failedIndices.has(index)) message.retry()
      else message.ack()
    }
  }
} satisfies ExportedHandler<Env, ProcessingTask>
