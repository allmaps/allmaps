import type { ProcessingQueue } from '@allmaps/api-shared/processing'

export const localProcessingQueue: ProcessingQueue = {
  async sendBatch(messages) {
    const response = await fetch('http://127.0.0.1:8787/__dev/iiif-queue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(messages),
      redirect: 'error',
      signal: AbortSignal.timeout(5000)
    })

    if (response.status !== 204)
      throw new Error(
        `Local IIIF queue rejected the batch (HTTP ${response.status})`
      )
  }
}
