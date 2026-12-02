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
  importTaskSchema,
  type ImportTask
} from '@allmaps/api-shared/processing'
import { getMetadataProcessors } from '@allmaps/iiif-inspector'
import { deriveMetadata, type MetadataPage } from './derive-metadata.js'
import { importResource } from './import-resource.js'

export class IiifProcessing extends WorkflowEntrypoint<Env, ImportTask> {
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

  async run(event: WorkflowEvent<ImportTask>, step: WorkflowStep) {
    const task = importTaskSchema.safeParse(event.payload)
    if (!task.success)
      throw new NonRetryableError('Invalid IIIF import message')

    const source = await this.databaseStep(
      step,
      'Verify and save source',
      (db) => importResource(db, task.data)
    )
    const { resourceType } = task.data
    if (resourceType === 'image' && !getMetadataProcessors('image').length)
      return source

    const processPage = (page: MetadataPage | null) =>
      this.databaseStep(
        step,
        `Derive metadata from ${page?.offset ?? 0}`,
        (db) => deriveMetadata(db, resourceType, source.id, page)
      )
    let nextPage = await processPage(null)
    while (nextPage) nextPage = await processPage(nextPage)
    return source
  }
}

export default {
  async queue(batch: MessageBatch<ImportTask>, env: Env) {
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
} satisfies ExportedHandler<Env, ImportTask>
