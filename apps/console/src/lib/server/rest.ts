import { getRequestEvent } from '$app/server'
import { error } from '@sveltejs/kit'

import { consoleEnv } from '$lib/server/console-env.js'
const restFetchTimeout = 10_000

type RestFetchOptions = Omit<RequestInit, 'body'> & {
  body?: BodyInit | null
  json?: unknown
}

export async function restFetch<T>(
  path: string,
  options: RestFetchOptions = {}
): Promise<T> {
  const event = getRequestEvent()
  const headers = new Headers(options.headers)
  const cookie = event.request.headers.get('cookie')

  if (cookie) {
    headers.set('cookie', cookie)
  }

  if (
    options.method &&
    !['GET', 'HEAD', 'OPTIONS'].includes(options.method.toUpperCase())
  ) {
    // SvelteKit can attach the page origin to server-side fetches.
    headers.set('origin', new URL(consoleEnv.PUBLIC_REST_BASE_URL).origin)
  }

  if (options.json !== undefined) {
    headers.set('content-type', 'application/json')
  }

  const response = await event.fetch(
    `${consoleEnv.PUBLIC_REST_BASE_URL}${path}`,
    {
      ...options,
      headers,
      signal: options.signal ?? AbortSignal.timeout(restFetchTimeout),
      body:
        options.json === undefined ? options.body : JSON.stringify(options.json)
    }
  )

  if (!response.ok) {
    const responseText = await response.text()
    error(
      response.status,
      responseText || `REST request failed: ${response.status}`
    )
  }

  if (response.status === 204) {
    return undefined as T
  }

  if (response.status === 202) {
    const body = await response.text()
    return (body ? JSON.parse(body) : undefined) as T
  }
  return (await response.json()) as T
}
