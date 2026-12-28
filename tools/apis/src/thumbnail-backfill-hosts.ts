import {
  isPublisherChallenge,
  PublisherHtmlError,
  type PublisherFetch
} from '@allmaps/api-shared/thumbnails'

class PublisherFailure extends Error {
  readonly retryAt?: number
  readonly reason: string
  constructor(hostname: string, reason: string, retryAt?: number) {
    super(`${hostname}: ${reason}`)
    this.reason = reason
    this.retryAt = retryAt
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

function retryAfter(value: string | null) {
  if (!value) return Infinity
  if (/^\d+$/.test(value)) return Date.now() + Number(value) * 1000
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : Infinity
}

export class ThumbnailBackfillHosts {
  private failures = new Map<
    string,
    { forbidden: number; transient: number; pauses: number; until: number }
  >()
  readonly summary = new Map<
    string,
    { completed: number; failed: number; deferred: number; reason?: string }
  >()

  private counts(host: string) {
    let counts = this.summary.get(host)
    if (!counts) {
      counts = { completed: 0, failed: 0, deferred: 0 }
      this.summary.set(host, counts)
    }
    return counts
  }

  defer(hostname: string) {
    const state = this.failures.get(hostname)
    if (!state || Date.now() >= state.until) return false
    this.counts(hostname).deferred++
    return true
  }

  private recordFailure(host: string, failure: PublisherFailure) {
    const state = this.failures.get(host) ?? {
      forbidden: 0,
      transient: 0,
      pauses: 0,
      until: 0
    }
    this.failures.set(host, state)
    // An individual image can be forbidden even while the service is healthy.
    if (failure.reason === 'HTTP 403') state.forbidden++
    else state.transient++
    if (
      failure.retryAt === undefined &&
      !state.pauses &&
      state.forbidden < 8 &&
      state.transient < 3
    )
      return

    const minutes = [5, 15, 60][state.pauses++] ?? Infinity
    state.until = Math.max(failure.retryAt ?? 0, Date.now() + minutes * 60_000)
    this.counts(host).reason = failure.reason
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
          challenge ? Infinity : retryAfter(response.headers.get('Retry-After'))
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
          throw new PublisherFailure(hostname, 'publisher challenge', Infinity)
        if (repeatedFailure)
          throw new PublisherFailure(hostname, 'HTTP ' + response.status)
      }
      return response
    }
    try {
      await operation(publisherFetch)
      if (hostname) this.counts(hostname).completed++
      return true
    } catch (error) {
      if (error instanceof DeferredPublisher) return false
      let failure: PublisherFailure | undefined
      if (error instanceof PublisherFailure) failure = error
      else if (error instanceof PublisherHtmlError)
        failure = new PublisherFailure(
          hostname,
          error.challenge ? 'publisher challenge' : 'unexpected HTML',
          error.challenge ? Infinity : undefined
        )
      else if (
        signal?.aborted &&
        error instanceof Error &&
        (error === signal.reason ||
          error.name === 'AbortError' ||
          error.name === 'TimeoutError')
      )
        failure = new PublisherFailure(hostname, 'publisher timeout')

      if (hostname) this.counts(hostname).failed++
      if (failure && hostname) {
        contacted.delete(hostname)
        this.recordFailure(hostname, failure)
      }
      throw error
    } finally {
      // Reset only after the image attempt, so successful info or tile requests
      // cannot hide a later failure from the same host on this image.
      for (const host of contacted) this.failures.delete(host)
    }
  }
}
