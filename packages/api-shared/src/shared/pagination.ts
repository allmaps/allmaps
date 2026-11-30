import { t } from 'elysia'
import { and, or, sql } from 'drizzle-orm'

import { setCacheControl } from '../elysia/cache.js'
import { ResponseError } from './errors.js'
import { clampLimit } from './limits.js'
import { MAX_PAGES } from './tiers.js'

import type { SQL, SQLWrapper } from 'drizzle-orm'
import type { UserRole } from './tiers.js'

type CursorValue = string | number | null

type Cursor = {
  version: 1
  scope: string
  order: string
  limit: number
  page: number
  direction: 'next' | 'prev'
  boundary: CursorValue[]
  expires: number
}

export type PaginationColumn = {
  column: SQLWrapper
  direction: 'asc' | 'desc'
  type: 'string' | 'number'
  nullable?: boolean
}

export type Pagination = {
  limit: number
  fetchLimit: number
  cursor?: Cursor
  finish: <Row>(rows: Row[], key: (row: Row) => CursorValue[]) => Promise<Row[]>
}

export const paginationQueryProperties = {
  cursor: t.Optional(
    t.String({
      minLength: 1,
      maxLength: 8192,
      description:
        'Cursor pagination: follow the next/prev URLs in the Link response header. ' +
        'The response body is unchanged. Limits and page caps depend on the current caller. ' +
        'Cursors expire after 24 hours and cannot be reused with different filters or page sizes. ' +
        'Results reflect current data, not a fixed snapshot. Exact totals are not provided.'
    })
  )
}

export const paginationHeaders = [
  'Link',
  'X-Pagination-Limit',
  'X-Pagination-Returned-Count',
  'X-Pagination-Page',
  'X-Pagination-Max-Pages',
  'X-Pagination-Limited'
]

export const paginationDetail = {
  responses: {
    200: {
      description: 'One page of results',
      headers: Object.fromEntries(
        paginationHeaders.map((name) => [
          name,
          { schema: { type: 'string' as const } }
        ])
      )
    }
  }
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function encode(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

function decode(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid base64url')
  return Uint8Array.from(
    atob(value.replaceAll('-', '+').replaceAll('_', '/')),
    (c) => c.charCodeAt(0)
  )
}

function invalidCursor(): never {
  throw new ResponseError('Invalid or expired pagination cursor', 400)
}

export async function createPagination(
  request: Request,
  set: { headers: Record<string, string | number> },
  secret: string,
  userRole: UserRole,
  order: string,
  publicCache: 'public-short' | 'public-medium' = 'public-short'
): Promise<Pagination> {
  if (!secret) throw new ResponseError('Pagination is not configured', 503)
  const url = new URL(request.url)
  const parameters = [...url.searchParams]
  const limits = parameters.filter(([name]) => name.toLowerCase() === 'limit')
  const cursors = parameters.filter(([name]) => name.toLowerCase() === 'cursor')
  if (cursors.length > 1) {
    throw new ResponseError('Duplicate pagination cursor', 400)
  }
  // The existing collection query parser uses the last occurrence of limit.
  const lastLimit = limits.at(-1)
  const requestedLimit = lastLimit ? Number(lastLimit[1]) : undefined
  if (
    requestedLimit !== undefined &&
    (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1)
  ) {
    throw new ResponseError('limit must be a positive integer', 400)
  }
  // Bind the endpoint and every filter, including repeated query parameters.
  const filters = parameters.filter(
    ([name]) => !['limit', 'cursor'].includes(name.toLowerCase())
  )
  // Keep repeated parameters in request order: parsers may use the last value.
  // Case-insensitive grouping also preserves the order of aliases used by map queries.
  filters.sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()))
  const scope = encode(
    new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        encoder.encode(JSON.stringify([url.origin, url.pathname, filters]))
      )
    )
  )
  // Domain separation keeps cursor signatures independent of authentication tokens.
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  )
  const signedBytes = (payload: string) =>
    encoder.encode(`allmaps-pagination-v1:${payload}`)
  let cursor: Cursor | undefined
  if (cursors.length) {
    try {
      const token = cursors[0][1]
      if (token.length > 8192) invalidCursor()
      const parts = token.split('.')
      if (
        parts.length !== 2 ||
        !(await crypto.subtle.verify(
          'HMAC',
          key,
          decode(parts[1]),
          signedBytes(parts[0])
        ))
      )
        invalidCursor()
      const parsed = JSON.parse(decoder.decode(decode(parts[0]))) as Cursor
      if (
        parsed.version !== 1 ||
        parsed.scope !== scope ||
        parsed.order !== order ||
        !Number.isSafeInteger(parsed.limit) ||
        parsed.limit < 1 ||
        !Number.isSafeInteger(parsed.page) ||
        parsed.page < 1 ||
        !['next', 'prev'].includes(parsed.direction) ||
        !Number.isFinite(parsed.expires) ||
        parsed.expires <= Date.now() ||
        !Array.isArray(parsed.boundary) ||
        parsed.boundary.length === 0 ||
        !parsed.boundary.every(
          (value) =>
            value === null ||
            typeof value === 'string' ||
            (typeof value === 'number' && Number.isFinite(value))
        )
      )
        invalidCursor()
      cursor = parsed
    } catch {
      invalidCursor()
    }
  }
  const limit = cursor?.limit ?? clampLimit(requestedLimit, userRole)
  if (
    cursor &&
    requestedLimit !== undefined &&
    requestedLimit !== cursor.limit
  ) {
    throw new ResponseError('Cannot change limit while following a cursor', 400)
  }
  const page = cursor?.page ?? 1
  const maxPages = MAX_PAGES[userRole]
  if (limit > clampLimit(limit, userRole) || page > maxPages) {
    throw new ResponseError(
      'Pagination exceeds the current caller’s limits',
      403
    )
  }
  const expires = cursor?.expires ?? Date.now() + 24 * 60 * 60 * 1000
  const firstPageUrl = new URL(url)
  for (const [name] of [...limits, ...cursors])
    firstPageUrl.searchParams.delete(name)
  firstPageUrl.searchParams.set('limit', String(limit))
  const link = async (
    direction: 'next' | 'prev',
    boundary: CursorValue[],
    targetPage: number
  ) => {
    const payload = encode(
      encoder.encode(
        JSON.stringify({
          version: 1,
          scope,
          order,
          limit,
          page: targetPage,
          direction,
          boundary,
          expires
        } satisfies Cursor)
      )
    )
    const signature = encode(
      new Uint8Array(
        await crypto.subtle.sign('HMAC', key, signedBytes(payload))
      )
    )
    const target = new URL(firstPageUrl)
    target.searchParams.set('cursor', `${payload}.${signature}`)
    return `<${target.href}>; rel="${direction}"`
  }
  setCacheControl(
    set,
    userRole === 'public' &&
      !cursor &&
      !request.headers.has('cookie') &&
      !request.headers.has('authorization')
      ? publicCache
      : 'private-no-store'
  )
  return {
    limit,
    fetchLimit: limit + 1,
    cursor,
    async finish(rows, getKey) {
      const more = rows.length > limit
      const result = rows.slice(0, limit)
      const backward = cursor?.direction === 'prev'
      if (backward) result.reverse()
      const hasPrevious = page > 1 && (backward ? more : Boolean(cursor))
      const hasNext = backward ? Boolean(cursor) : more
      const links: string[] = []
      if (result.length) {
        if (hasPrevious)
          links.push(await link('prev', getKey(result[0]), page - 1))
        if (hasNext && page < maxPages)
          links.push(
            await link('next', getKey(result[result.length - 1]), page + 1)
          )
      }
      // An empty page can occur after concurrent deletions. Restart from page one.
      if (!result.length && cursor) {
        links.push(`<${firstPageUrl.href}>; rel="first"`)
      }
      if (links.length) set.headers.Link = links.join(', ')
      set.headers['X-Pagination-Limit'] = limit
      set.headers['X-Pagination-Returned-Count'] = result.length
      set.headers['X-Pagination-Page'] = page
      set.headers['X-Pagination-Max-Pages'] = maxPages
      set.headers['X-Pagination-Limited'] = String(hasNext && page >= maxPages)
      return result
    }
  }
}

// PostgreSQL defaults: ASC NULLS LAST, DESC NULLS FIRST. Reverse both for prev.
export function paginationOrder(
  pagination: Pagination,
  columns: PaginationColumn[]
): SQL[] {
  const backward = pagination.cursor?.direction === 'prev'
  return columns.map(({ column, direction }) => {
    const descending = (direction === 'desc') !== backward
    return descending
      ? sql`${column} DESC NULLS FIRST`
      : sql`${column} ASC NULLS LAST`
  })
}

export function paginationWhere(
  pagination: Pagination,
  columns: PaginationColumn[]
): SQL | undefined {
  const cursor = pagination.cursor
  if (!cursor) return
  if (cursor.boundary.length !== columns.length) invalidCursor()
  for (const [index, { type, nullable }] of columns.entries()) {
    const value = cursor.boundary[index]
    if (value === null ? !nullable : typeof value !== type) invalidCursor()
  }
  // A row comparison provides a single index seek for uniform, non-null keys.
  if (
    columns.every(
      ({ direction, nullable }) =>
        direction === columns[0].direction && !nullable
    )
  ) {
    const descending =
      (columns[0].direction === 'desc') !== (cursor.direction === 'prev')
    const fields = sql.join(
      columns.map(({ column }) => sql`${column}`),
      sql`, `
    )
    const values = sql.join(
      cursor.boundary.map((value) => sql`${value}`),
      sql`, `
    )
    return descending
      ? sql`(${fields}) < (${values})`
      : sql`(${fields}) > (${values})`
  }
  const prefix: SQL[] = []
  const choices: SQL[] = []
  for (const [index, { column, direction, nullable }] of columns.entries()) {
    const value = cursor.boundary[index]
    const descending = (direction === 'desc') !== (cursor.direction === 'prev')
    // Raw SQL parameters preserve timestamp microseconds instead of mapping via Date.
    const after =
      value === null
        ? descending
          ? sql`${column} IS NOT NULL`
          : sql`FALSE`
        : descending
          ? sql`${column} < ${value}`
          : or(
              sql`${column} > ${value}`,
              nullable ? sql`${column} IS NULL` : undefined
            )!
    choices.push(and(...prefix, after)!)
    prefix.push(
      value === null ? sql`${column} IS NULL` : sql`${column} = ${value}`
    )
  }
  return or(...choices)
}
