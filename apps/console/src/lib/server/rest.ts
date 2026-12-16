import { getRequestEvent } from '$app/server'
import { error } from '@sveltejs/kit'

import { consoleEnv } from '$lib/server/console-env.js'
const restFetchTimeout = 10_000

type RestFetchOptions = Omit<RequestInit, 'body'> & {
  body?: BodyInit | null
  json?: unknown
}

export async function restResponse(
  path: string,
  options: RestFetchOptions = {}
): Promise<Response> {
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

  return event.fetch(`${consoleEnv.PUBLIC_REST_BASE_URL}${path}`, {
    ...options,
    headers,
    signal: options.signal ?? AbortSignal.timeout(restFetchTimeout),
    body:
      options.json === undefined ? options.body : JSON.stringify(options.json)
  })
}

async function restRequest(path: string, options: RestFetchOptions = {}) {
  const response = await restResponse(path, options)
  if (!response.ok) {
    // Page errors are serialized into the HTML. Keep upstream diagnostics private.
    if (!options.method || options.method === 'GET') {
      error(response.status, 'Could not load the requested data.')
    }
    const responseText = await response.text()
    error(
      response.status,
      responseText || `REST request failed: ${response.status}`
    )
  }

  return response
}

export async function restFetch<T>(
  path: string,
  options: RestFetchOptions = {}
): Promise<T> {
  const response = await restRequest(path, options)
  if (response.status === 204) {
    return undefined as T
  }

  if (response.status === 202) {
    const body = await response.text()
    return (body ? JSON.parse(body) : undefined) as T
  }
  return (await response.json()) as T
}

export async function restPages<T>(path: string, params: URLSearchParams) {
  const query = new URLSearchParams(params)
  const rows: T[] = []
  let cursor: string | null = '*'
  while (cursor) {
    query.set('cursor', cursor)
    const response = await restRequest(`${path}?${query}`)
    rows.push(...((await response.json()) as T[]))
    const next = response.headers
      .get('link')
      ?.match(/<([^>]+)>;\s*rel="next"/)?.[1]
    // Only reuse the cursor, keeping the original API, scope and limit.
    cursor = next ? new URL(next).searchParams.get('cursor') : null
  }
  return rows
}
