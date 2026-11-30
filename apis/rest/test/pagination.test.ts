import { afterEach, expect, test, vi } from 'vitest'
import { createPagination } from '@allmaps/api-shared'
import type { UserRole } from '@allmaps/api-shared'
import { env } from './helpers.js'

function links(headers: Record<string, string | number>) {
  return Object.fromEntries(
    [...String(headers.Link ?? '').matchAll(/<([^>]+)>; rel="([^"]+)"/g)].map(
      (match) => [match[2], match[1]]
    )
  )
}

async function page(
  url = 'https://api.example/images?limit=2',
  role: UserRole = 'public',
  order = 'images:id:v1'
) {
  const set = { headers: {} as Record<string, string | number> }
  const pagination = await createPagination(
    new Request(url),
    set,
    env.BETTER_AUTH_SECRET,
    role,
    order
  )
  return { set, pagination }
}

afterEach(() => vi.useRealTimers())

test('next links preserve filters and the effective page size', async () => {
  const first = await page(
    'https://api.example/images?georeferenced=true&limit=2'
  )
  expect(await first.pagination.finish(['a', 'b', 'c'], (id) => [id])).toEqual([
    'a',
    'b'
  ])
  const next = new URL(links(first.set.headers).next)
  expect(next.searchParams.get('georeferenced')).toBe('true')
  expect(next.searchParams.get('limit')).toBe('2')
})

test('links use the effective size when limit occurs more than once', async () => {
  const first = await page('https://api.example/images?LIMIT=5&limit=2')
  await first.pagination.finish(['a', 'b', 'c'], (id) => [id])
  const next = new URL(links(first.set.headers).next)
  expect([...next.searchParams.keys()]).toEqual(['limit', 'cursor'])
  expect(next.searchParams.get('limit')).toBe('2')
  await expect(page(next.href)).resolves.toBeDefined()
})

test.each([
  ['public', 5],
  ['user', 10],
  ['admin', 100]
] as const)('stops at the %s page cap', async (role, maxPages) => {
  let url = 'https://api.example/images?limit=1'
  for (let position = 1; position < maxPages; position++) {
    const result = await page(url, role)
    await result.pagination.finish(['a', 'b'], (id) => [id])
    url = links(result.set.headers).next
  }
  const last = await page(url, role)
  await last.pagination.finish(['a', 'b'], (id) => [id])
  expect(last.set.headers['X-Pagination-Page']).toBe(maxPages)
  expect(last.set.headers['X-Pagination-Limited']).toBe('true')
  expect(links(last.set.headers).next).toBeUndefined()
  expect(links(last.set.headers).prev).toBeDefined()
})

test.each([
  'limit=0',
  'limit=-1',
  'limit=1.5',
  'limit=NaN',
  'limit=Infinity',
  'limit=',
  'cursor=a&cursor=b',
  'cursor=bad',
  'cursor='
])('rejects invalid pagination input %s', async (query) => {
  await expect(
    page(`https://api.example/images?${query}`)
  ).rejects.toMatchObject({ status: 400 })
})

test('rejects tampering, another endpoint, changed filters, size, or ordering', async () => {
  const first = await page(
    'https://api.example/images?limit=2&georeferenced=true'
  )
  await first.pagination.finish(['a', 'b', 'c'], (id) => [id])
  const next = links(first.set.headers).next
  const tampered = new URL(next)
  const cursor = tampered.searchParams.get('cursor')!
  const [payload, signature] = cursor.split('.')
  tampered.searchParams.set(
    'cursor',
    `${payload}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`
  )
  for (const url of [
    tampered.href,
    next.replace('/images?', '/manifests?'),
    next.replace('georeferenced=true', 'georeferenced=false'),
    next.replace('limit=2', 'limit=1')
  ]) {
    await expect(page(url)).rejects.toMatchObject({ status: 400 })
  }
  await expect(page(next, 'public', 'different-order')).rejects.toMatchObject({
    status: 400
  })
})

test('rejects expired cursors without extending expiry on every page', async () => {
  vi.useFakeTimers()
  const first = await page()
  await first.pagination.finish(['a', 'b', 'c'], (id) => [id])
  const second = await page(links(first.set.headers).next)
  vi.advanceTimersByTime(23 * 60 * 60 * 1000)
  await second.pagination.finish(['c', 'd', 'e'], (id) => [id])
  vi.advanceTimersByTime(2 * 60 * 60 * 1000)
  await expect(page(links(second.set.headers).next)).rejects.toMatchObject({
    status: 400
  })
})

test('rechecks the page allowance after a role downgrade', async () => {
  let url = 'https://api.example/images?limit=1'
  for (let i = 0; i < 5; i++) {
    const result = await page(url, 'user')
    await result.pagination.finish([String(i), String(i + 1)], (id) => [id])
    url = links(result.set.headers).next
  }
  await expect(page(url, 'public')).rejects.toMatchObject({ status: 403 })
})

test('empty and final pages have no next link; deleted pages offer a restart', async () => {
  const first = await page()
  await first.pagination.finish([], (id: string) => [id])
  expect(first.set.headers['X-Pagination-Returned-Count']).toBe(0)
  expect(links(first.set.headers)).toEqual({})
  const nonempty = await page()
  await nonempty.pagination.finish(['a', 'b', 'c'], (id) => [id])
  const last = await page(links(nonempty.set.headers).next)
  await last.pagination.finish(['c'], (id) => [id])
  expect(links(last.set.headers).next).toBeUndefined()
  expect(last.set.headers['X-Pagination-Limited']).toBe('false')
  const deleted = await page(links(nonempty.set.headers).next)
  await deleted.pagination.finish([], (id: string) => [id])
  expect(
    new URL(links(deleted.set.headers).first).searchParams.has('cursor')
  ).toBe(false)
})

test('reordering repeated filter values cannot change the effective query', async () => {
  const first = await page(
    'https://api.example/images?limit=2&modifiedAfter=2025-01-01&modifiedafter=2026-01-01'
  )
  await first.pagination.finish(['a', 'b', 'c'], (id) => [id])
  const next = links(first.set.headers).next
  await expect(page(next)).resolves.toBeDefined()
  const changed = new URL(next)
  changed.searchParams.delete('modifiedAfter')
  changed.searchParams.append('modifiedAfter', '2025-01-01')
  await expect(page(changed.href)).rejects.toMatchObject({ status: 400 })
})
