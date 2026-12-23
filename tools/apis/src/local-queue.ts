import type {
  ProcessingLane,
  ProcessingQueue
} from '@allmaps/api-shared/processing'

function localProcessingQueue(lane: ProcessingLane): ProcessingQueue {
  return {
    async sendBatch(messages) {
      const response = await fetch('http://127.0.0.1:8787/__dev/processing', {
        method: 'POST',
        headers: {
          'X-Allmaps-Processing': lane,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(messages),
        redirect: 'error',
        signal: AbortSignal.timeout(5000)
      })

      if (response.status !== 204)
        throw new Error(
          `Local processing queue rejected the batch (HTTP ${response.status})`
        )
    }
  }
}

export const localProcessingQueues = {
  interactive: localProcessingQueue('interactive'),
  bulk: localProcessingQueue('bulk')
}
