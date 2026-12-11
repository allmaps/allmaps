import {
  isPublisherChallenge,
  PublisherHtmlError,
  type PublisherFetch
} from '@allmaps/api-shared/thumbnails'

class PublisherFailure extends Error {
  readonly immediate: boolean
  readonly reason: string
  constructor(hostname: string, reason: string, immediate = false) {
    super(`${hostname}: ${reason}`)
    this.reason = reason
    this.immediate = immediate
  }
}

class DeferredPublisher extends Error {}

// Only inspect a bounded prefix. Never write publisher HTML or signed URLs to logs.
async function errorPagePrefix(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const prefix = new Uint8Array(8192)
  let length = 0
  try {
    while (length < prefix.length) {
      const { done, value } = await reader.read()
      if (done) break
      const chunk = value.subarray(0, prefix.length - length)
      prefix.set(chunk, length)
      length += chunk.length
    }
    return new TextDecoder().decode(prefix.subarray(0, length))
  } finally {
    try {
      await reader.cancel()
    } finally {
      reader.releaseLock()
    }
  }
}

export class ThumbnailBackfillHosts {
  private streaks = new Map<string, number>()
  readonly skipped = new Map<string, { reason: string; deferred: number }>()

  defer(hostname: string) {
    const skipped = this.skipped.get(hostname)
    if (!skipped) return false
    skipped.deferred++
    return true
  }

  async publish(operation: (publisherFetch: PublisherFetch) => Promise<void>) {
    const contacted = new Set<string>()
    let hostname = ''
    let signal: AbortSignal | null | undefined
    const publisherFetch: PublisherFetch = async (url, init) => {
      hostname = new URL(url).hostname
      if (this.defer(hostname)) throw new DeferredPublisher()
      contacted.add(hostname)
      signal = init.signal
      let response: Response
      try {
        response = await fetch(url, init)
      } catch (error) {
        const cause = error instanceof Error ? error.cause : undefined
        if (
          error instanceof Error &&
          (error.name === 'TimeoutError' ||
            (cause &&
              typeof cause === 'object' &&
              'code' in cause &&
              [
                'ETIMEDOUT',
                'UND_ERR_CONNECT_TIMEOUT',
                'UND_ERR_HEADERS_TIMEOUT'
              ].includes(String(cause.code))))
        )
          throw new PublisherFailure(hostname, 'publisher timeout')
        throw error
      }
      const challenge = response.headers.get('cf-mitigated') === 'challenge'
      if (challenge || response.status === 429) {
        await response.body?.cancel()
        throw new PublisherFailure(
          hostname,
          challenge ? 'publisher challenge' : 'HTTP 429',
          true
        )
      }
      const repeatedFailure =
        response.status === 403 ||
        response.status === 408 ||
        response.status >= 500
      if (
        repeatedFailure ||
        (response.status >= 400 &&
          response.headers.get('content-type')?.includes('text/html'))
      ) {
        if (isPublisherChallenge(await errorPagePrefix(response)))
          throw new PublisherFailure(hostname, 'publisher challenge', true)
        if (repeatedFailure)
          throw new PublisherFailure(hostname, 'HTTP ' + response.status)
      }
      return response
    }
    try {
      await operation(publisherFetch)
      return true
    } catch (error) {
      if (error instanceof DeferredPublisher) return false
      let failure: PublisherFailure | undefined
      if (error instanceof PublisherFailure) failure = error
      else if (error instanceof PublisherHtmlError)
        failure = new PublisherFailure(
          hostname,
          error.challenge ? 'publisher challenge' : 'unexpected HTML',
          error.challenge
        )
      else if (
        signal?.aborted &&
        error instanceof Error &&
        (error === signal.reason ||
          error.name === 'AbortError' ||
          error.name === 'TimeoutError')
      )
        failure = new PublisherFailure(hostname, 'publisher timeout')

      if (failure && hostname) {
        contacted.delete(hostname)
        const streak = (this.streaks.get(hostname) ?? 0) + 1
        this.streaks.set(hostname, streak)
        if (failure.immediate || streak >= 3)
          this.skipped.set(hostname, { reason: failure.reason, deferred: 0 })
      }
      throw error
    } finally {
      // Reset only after the image attempt, so successful info or tile requests
      // cannot hide a later failure from the same host on this image.
      for (const host of contacted) this.streaks.delete(host)
    }
  }
}
