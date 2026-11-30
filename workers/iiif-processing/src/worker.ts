import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep
} from 'cloudflare:workers'
import { NonRetryableError } from 'cloudflare:workflows'
import { getPgContext, type PgDb } from '@allmaps/db'
import { ResponseError } from '@allmaps/api-shared'
import {
  sendTasks,
  type MetadataTask,
  type ProcessingTask
} from '@allmaps/api-shared/processing'
import {
  backfillPhases,
  backfillTask,
  selectBackfillPage
} from '@allmaps/api-shared/backfill'
import { missingThumbnails } from '@allmaps/api-shared/db'
import { deriveMetadata } from './derive-metadata.js'
import { importResource, publishThumbnails } from './tasks.js'

type WorkflowTask = ProcessingTask | { type: 'reconcile' }
const pageSize = 100

export class IiifProcessing extends WorkflowEntrypoint<Env, WorkflowTask> {
  private databaseStep<T extends Rpc.Serializable<T>>(
    step: WorkflowStep,
    name: string,
    operation: (db: PgDb) => Promise<T>
  ) {
    return step.do(
      name,
      { retries: { limit: 4, delay: '10 seconds', backoff: 'exponential' } },
      async () => {
        const context = getPgContext(this.env.HYPERDRIVE.connectionString)
        try {
          return await operation(context.db)
        } catch (error) {
          if (
            error instanceof ResponseError &&
            [400, 403, 404, 422].includes(error.status)
          ) {
            throw new NonRetryableError(error.message)
          }
          throw error
        } finally {
          await context.close()
        }
      }
    )
  }

  private async inspectMetadata(step: WorkflowStep, task: MetadataTask) {
    for (let offset = 0; ; offset += pageSize) {
      const hasMore = await this.databaseStep(
        step,
        `Inspect metadata from ${offset}`,
        (db) => deriveMetadata(db, task, offset, pageSize)
      )
      if (!hasMore) return
    }
  }

  private async reconcile(step: WorkflowStep) {
    const options = {
      mode: 'all' as const,
      thumbnailsEnabled: Boolean(this.env.IMAGES && this.env.THUMBNAILS)
    }
    for (const phase of backfillPhases) {
      let cursor = ''
      do {
        const after = cursor
        cursor = await this.databaseStep(
          step,
          `Queue missing ${phase} outputs after ${after}`,
          async (db) => {
            const rows = await selectBackfillPage(
              db,
              phase,
              options,
              after,
              pageSize
            )
            await sendTasks(
              this.env.IIIF_QUEUE,
              rows.map((row) => backfillTask(phase, row, options))
            )
            return rows.length === pageSize ? rows[rows.length - 1].id : ''
          }
        )
      } while (cursor)
    }
  }

  async run(event: WorkflowEvent<WorkflowTask>, step: WorkflowStep) {
    const task = event.payload
    if (task.type === 'reconcile') return this.reconcile(step)
    if (task.type === 'metadata') return this.inspectMetadata(step, task)

    const { IMAGES, THUMBNAILS } = this.env
    if (task.type === 'thumbnail') {
      if (!IMAGES || !THUMBNAILS)
        return step.do('Skip development thumbnails', async () => ({
          skipped: true
        }))
      await this.databaseStep(step, 'Publish thumbnails', (db) =>
        publishThumbnails(
          db,
          { IMAGES, THUMBNAILS },
          task.imageId,
          Boolean(task.force)
        )
      )
      return
    }

    const source = await this.databaseStep(
      step,
      'Verify and save source',
      (db) => importResource(db, task)
    )
    await this.inspectMetadata(step, {
      type: 'metadata',
      resourceType: task.resourceType,
      resourceId: source.id,
      sourceChecksum: source.checksum
    })
    if (IMAGES && THUMBNAILS) {
      // Each eligible image gets its own Workflow so a large manifest stays bounded.
      let cursor = ''
      do {
        const after = cursor
        cursor = await this.databaseStep(
          step,
          `Queue thumbnails after ${after}`,
          async (db) => {
            const images = await missingThumbnails(
              db,
              task.resourceType,
              source.id,
              { after, limit: pageSize }
            )
            await sendTasks(
              this.env.IIIF_QUEUE,
              images.map((image) => ({ type: 'thumbnail', imageId: image.id }))
            )
            return images.length === pageSize
              ? images[images.length - 1].id
              : ''
          }
        )
      } while (cursor)
    }
    return { id: source.id, uri: source.uri }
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
  },
  async scheduled(event: ScheduledController, env: Env) {
    await env.PROCESS.create({
      id: `reconcile-${event.scheduledTime}`,
      params: { type: 'reconcile' }
    })
  }
} satisfies ExportedHandler<Env, ProcessingTask>
