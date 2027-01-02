import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, expect, test, vi } from 'vitest'

import { importCollection, redactError } from '../src/import.ts'
import { parseArguments } from '../src/cli.ts'
import { HttpError, requestJson } from '../src/http.ts'

const collectionUrl = 'https://iiif.example/collection'
const apiUrl = 'https://api.example'
const cookie =
  '__Secure-allmaps.session_token=secret-session; allmaps.session_data=secret-cache'
const urls = [1, 2, 3].map((index) => `https://iiif.example/manifest/${index}`)
const directories: string[] = []
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), 'allmaps-iiif-import-'))
  directories.push(directory)
  return {
    collectionUrl,
    apiUrl,
    cookie,
    batchSize: 1,
    statePath: path.join(directory, 'state.jsonl')
  }
}

function collection() {
  return {
    id: collectionUrl,
    type: 'Collection',
    items: urls.map((id) => ({ id, type: 'Manifest' }))
  }
}

function apiFetch(
  post: (url: string) => Response | Promise<Response> = (url) =>
    Response.json({ id: url.split('/').at(-1), uri: url })
) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input) === collectionUrl) {
      expect(init?.headers).toBeUndefined()
      return Response.json(collection())
    }
    expect(String(input)).toBe(`${apiUrl}/manifests`)
    expect(init?.method).toBe('POST')
    expect(init?.redirect).toBe('error')
    expect(new Headers(init?.headers).get('Cookie')).toBe(cookie)
    const body = JSON.parse(String(init?.body))
    expect(Object.keys(body)).toEqual(['url'])
    return await post(body.url)
  })
}

test('dry run discovers without credentials, POST requests, or checkpoint writes', async () => {
  const options = await setup()
  const fetchFn = apiFetch()
  const summary = await importCollection({
    ...options,
    cookie: undefined,
    dryRun: true,
    fetchFn
  })
  expect(summary).toMatchObject({ discovered: 3, successful: 0, failed: 0 })
  expect(fetchFn).toHaveBeenCalledTimes(1)
  expect(await readdir(path.dirname(options.statePath))).toEqual([])
})

test('imports one manifest per request and resumes by skipping successes', async () => {
  const options = await setup()
  const fetchFn = apiFetch()
  expect(
    await importCollection({ ...options, fetchFn, limit: 1 })
  ).toMatchObject({ successful: 1, selected: 1 })
  const state = await checkpoint(options.statePath)
  expect(state.results[urls[0]]).toEqual({
    status: 'success',
    id: '1',
    uri: urls[0]
  })
  expect(JSON.stringify(state)).not.toContain('secret')
  expect(await importCollection({ ...options, fetchFn })).toMatchObject({
    successful: 2,
    skipped: 1
  })
  expect(fetchFn).toHaveBeenCalledTimes(5)
})

test('continues after individual failures and retries them on the next run', async () => {
  const options = await setup()
  const fetchFn = apiFetch((url) =>
    url === urls[1]
      ? new Response('Invalid manifest', { status: 422 })
      : Response.json({ id: 'id', uri: url })
  )
  expect(await importCollection({ ...options, fetchFn })).toMatchObject({
    successful: 2,
    failed: 1,
    stopped: false
  })
  expect(
    await importCollection({ ...options, fetchFn: apiFetch() })
  ).toMatchObject({ successful: 1, skipped: 2, failed: 0 })
})

test.each([401, 403])(
  'stops on HTTP %i without retrying or submitting later manifests',
  async (status) => {
    const options = await setup()
    const fetchFn = apiFetch(() => new Response('Unauthorized', { status }))
    const sleep = vi.fn(async () => {})
    expect(
      await importCollection({ ...options, fetchFn, sleep })
    ).toMatchObject({ failed: 1, stopped: true })
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(sleep).not.toHaveBeenCalled()
  }
)

test('saves every concurrent success without overlapping checkpoint writes', async () => {
  const options = await setup()
  let active = 0
  let maximum = 0
  const fetchFn = apiFetch(async (url) => {
    active++
    maximum = Math.max(maximum, active)
    await new Promise((resolve) => setTimeout(resolve, 5))
    active--
    return Response.json({ id: 'id', uri: url })
  })
  expect(
    await importCollection({ ...options, fetchFn, concurrency: 2 })
  ).toMatchObject({ successful: 3 })
  expect(maximum).toBe(2)
  const state = await checkpoint(options.statePath)
  expect(Object.keys(state.results)).toHaveLength(3)
  expect(await readdir(path.dirname(options.statePath))).toEqual([
    'state.jsonl'
  ])
})

test('authentication failure drains in-flight imports without starting more', async () => {
  const options = await setup()
  const fetchFn = apiFetch(async (url) => {
    if (url === urls[0]) return new Response('Unauthorized', { status: 401 })
    await new Promise((resolve) => setTimeout(resolve, 10))
    return Response.json({ id: '2', uri: url })
  })
  expect(
    await importCollection({ ...options, fetchFn, concurrency: 2 })
  ).toMatchObject({
    failed: 1,
    successful: 1,
    stopped: true
  })
  expect(fetchFn).toHaveBeenCalledTimes(3)
  const state = await checkpoint(options.statePath)
  expect(state.results[urls[1]].status).toBe('success')
  expect(state.results[urls[2]]).toBeUndefined()
})

test('checkpoint write failures stop new submissions and are reported', async () => {
  const options = await setup()
  const fetchFn = apiFetch(async (url) => {
    // Make the checkpoint destination unwritable after the initial read.
    await mkdir(options.statePath)
    return Response.json({ id: 'id', uri: url })
  })
  await expect(importCollection({ ...options, fetchFn })).rejects.toThrow()
  expect(fetchFn).toHaveBeenCalledTimes(2)
  expect(await readdir(path.dirname(options.statePath))).toEqual([
    'state.jsonl'
  ])
})

test('rejects mismatched and malformed checkpoints before making any requests', async () => {
  const options = await setup()
  const fetchFn = apiFetch()
  await writeFile(
    options.statePath,
    JSON.stringify({
      version: 1,
      collectionUrl: `${collectionUrl}/other`,
      apiUrl,
      results: {}
    })
  )
  await expect(importCollection({ ...options, fetchFn })).rejects.toThrow(
    'different collection'
  )
  await writeFile(options.statePath, '{}')
  await expect(importCollection({ ...options, fetchFn })).rejects.toThrow()
  expect(fetchFn).not.toHaveBeenCalled()
})

test('collection discovery failure sends no POSTs and writes no state', async () => {
  const options = await setup()
  const fetchFn = vi.fn(async () =>
    Response.json({ id: collectionUrl, type: 'Manifest' })
  )
  await expect(importCollection({ ...options, fetchFn })).rejects.toThrow(
    'Could not discover collection'
  )
  expect(fetchFn).toHaveBeenCalledTimes(1)
  expect(await readdir(path.dirname(options.statePath))).toEqual([])
})

test('redacts cookie values from persisted errors and progress', async () => {
  const options = await setup()
  const onProgress = vi.fn()
  const fetchFn = apiFetch(
    () => new Response(`Bad cookie: ${cookie}`, { status: 400 })
  )
  await importCollection({ ...options, fetchFn, onProgress })
  expect(await readFile(options.statePath, 'utf8')).not.toContain('secret')
  expect(JSON.stringify(onProgress.mock.calls)).not.toContain('secret')
  expect(redactError(new Error('secret-session'), cookie)).toBe('[redacted]')
})

test('rejects unsuccessful response shapes rather than marking them imported', async () => {
  const options = await setup()
  expect(
    await importCollection({
      ...options,
      fetchFn: apiFetch(() => Response.json({ error: 'Failed' })),
      limit: 1
    })
  ).toMatchObject({ failed: 1, successful: 0 })
})

test.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
  'rejects invalid batch size/concurrency/limit %s',
  async (value) => {
    const options = await setup()
    const fetchFn = apiFetch()
    await expect(
      importCollection({ ...options, batchSize: value, fetchFn })
    ).rejects.toThrow('positive integer')
    await expect(
      importCollection({ ...options, concurrency: value, fetchFn })
    ).rejects.toThrow('positive integer')
    await expect(
      importCollection({ ...options, limit: value, fetchFn })
    ).rejects.toThrow('positive integer')
    expect(fetchFn).not.toHaveBeenCalled()
  }
)

test('requires a cookie for imports and a clean HTTP API URL', async () => {
  const options = await setup()
  await expect(
    importCollection({ ...options, cookie: undefined })
  ).rejects.toThrow('ALLMAPS_SESSION_COOKIE')
  await expect(
    importCollection({ ...options, apiUrl: `${apiUrl}?query=1` })
  ).rejects.toThrow('query or fragment')
  await expect(
    importCollection({ ...options, apiUrl: 'https://user:pass@api.example' })
  ).rejects.toThrow('credentials')
})

test('parses command arguments and provides help without requiring URLs', () => {
  expect(parseArguments(['--help'])).toBeUndefined()
  expect(
    parseArguments([
      collectionUrl,
      '--api-url',
      apiUrl,
      '--dry-run',
      '--limit',
      '1',
      '--batch-size',
      '25',
      '--concurrency',
      '2'
    ])
  ).toMatchObject({
    collectionUrl,
    apiUrl,
    dryRun: true,
    limit: 1,
    batchSize: 25,
    concurrency: 2
  })
  expect(() => parseArguments([collectionUrl])).toThrow('--api-url')
  expect(() =>
    parseArguments([collectionUrl, '--api-url', apiUrl, '--unknown'])
  ).toThrow()
})

test('retries network errors, HTTP 429 and 5xx, honoring Retry-After', async () => {
  const sleep = vi.fn(async () => {})
  const fetchFn = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError('Network failure'))
    .mockResolvedValueOnce(
      new Response('Rate limited', {
        status: 429,
        headers: { 'Retry-After': '10' }
      })
    )
    .mockResolvedValueOnce(new Response('Unavailable', { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
  expect(await requestJson(apiUrl, {}, { fetchFn, sleep })).toEqual({
    ok: true
  })
  expect(sleep.mock.calls).toEqual([[1000], [10000], [4000]])
  expect(fetchFn.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal)
})

test('uses HTTP-date Retry-After values', async () => {
  const sleep = vi.fn<(milliseconds: number) => Promise<void>>(async () => {})
  const fetchFn = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response('', {
        status: 429,
        headers: { 'Retry-After': new Date(Date.now() + 30_000).toUTCString() }
      })
    )
    .mockResolvedValueOnce(Response.json({ ok: true }))
  await requestJson(apiUrl, {}, { fetchFn, sleep })
  expect(sleep.mock.calls[0][0]).toBeGreaterThan(28_000)
})

test('exhausts retries and does not retry malformed JSON or ordinary HTTP failures', async () => {
  const sleep = vi.fn(async () => {})
  const fetchFn = vi.fn(
    async () => new Response('Unavailable', { status: 503 })
  )
  await expect(
    requestJson(apiUrl, {}, { fetchFn, sleep })
  ).rejects.toBeInstanceOf(HttpError)
  expect(fetchFn).toHaveBeenCalledTimes(4)
  const badJson = vi.fn(async () => new Response('not JSON'))
  await expect(
    requestJson(apiUrl, {}, { fetchFn: badJson, sleep })
  ).rejects.toThrow('Invalid JSON')
  expect(badJson).toHaveBeenCalledTimes(1)
})

async function checkpoint(filename: string) {
  const [header, ...entries] = (await readFile(filename, 'utf8'))
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line))
  expect(header).toEqual({ version: 2, collectionUrl, apiUrl })
  return {
    results: Object.fromEntries(entries.map(({ url, result }) => [url, result]))
  }
}

test('defaults to 100 manifests per POST and appends accepted URLs only once across resumes', async () => {
  const options = await setup()
  const items = Array.from({ length: 203 }, (_, index) => ({
    id: collectionUrl + '/' + index,
    type: 'Manifest'
  }))
  const batches: { url: string }[][] = []
  const fetchFn: typeof fetch = async (input, init) => {
    if (String(input) === collectionUrl)
      return Response.json({ ...collection(), items })
    expect(String(input)).toBe(apiUrl + '/manifests')
    expect(new Headers(init?.headers).get('Cookie')).toBe(cookie)
    batches.push(JSON.parse(String(init?.body)))
    return new Response(null, { status: 202 })
  }
  const run = { ...options, batchSize: undefined, fetchFn }
  expect(await importCollection({ ...run, limit: 100 })).toMatchObject({
    accepted: 100,
    successful: 0,
    failed: 0
  })
  const first = await readFile(options.statePath, 'utf8')
  expect(await importCollection(run)).toMatchObject({
    accepted: 103,
    skipped: 100
  })
  expect(batches.map((batch) => batch.length)).toEqual([100, 100, 3])
  expect(batches.flat()).toEqual(items.map(({ id }) => ({ url: id })))
  expect((await readFile(options.statePath, 'utf8')).startsWith(first)).toBe(
    true
  )
  expect(Object.values((await checkpoint(options.statePath)).results)).toEqual(
    items.map(() => ({ status: 'accepted' }))
  )
  expect(await importCollection(run)).toMatchObject({
    accepted: 0,
    skipped: 203
  })
  expect(batches).toHaveLength(3)
})

test('retries a rejected batch without resubmitting accepted URLs', async () => {
  const options = await setup()
  const fetchFn = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(collection()))
    .mockResolvedValueOnce(new Response('Bad batch', { status: 400 }))
    .mockResolvedValueOnce(new Response(null, { status: 202 }))
  expect(
    await importCollection({ ...options, batchSize: 2, fetchFn })
  ).toMatchObject({ accepted: 1, failed: 2 })
  expect(
    await importCollection({ ...options, fetchFn: apiFetch() })
  ).toMatchObject({ successful: 2, skipped: 1 })
  expect(
    await importCollection({ ...options, fetchFn: apiFetch() })
  ).toMatchObject({ skipped: 3 })
})

test('converts an existing JSON checkpoint and recovers from an interrupted append', async () => {
  const options = await setup()
  const success = { status: 'success', id: '1', uri: urls[0] }
  await writeFile(
    options.statePath,
    JSON.stringify(
      { version: 1, collectionUrl, apiUrl, results: { [urls[0]]: success } },
      null,
      2
    )
  )
  const fetchFn = apiFetch(() => new Response(null, { status: 202 }))
  expect(
    await importCollection({ ...options, fetchFn, limit: 2 })
  ).toMatchObject({ skipped: 1, accepted: 1 })
  expect((await checkpoint(options.statePath)).results[urls[0]]).toEqual(
    success
  )
  await appendFile(options.statePath, '{"url":"incompl')
  expect(await importCollection({ ...options, fetchFn })).toMatchObject({
    skipped: 2,
    accepted: 1
  })
  expect(Object.keys((await checkpoint(options.statePath)).results)).toEqual(
    urls
  )
})
