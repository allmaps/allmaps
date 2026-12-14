import { t } from 'elysia'
import { z } from 'zod'
import { sql } from 'drizzle-orm'

import { setCacheControl } from '../elysia/cache.js'
import { ResponseError } from './errors.js'
import { clampLimit, needsElevatedLimitRole } from './limits.js'
import { MAX_PAGES } from './tiers.js'

import type { SQL, SQLWrapper } from 'drizzle-orm'
import type { UserRole } from './tiers.js'

const cursorSchema = z.object({
  limit: z.number().int().positive(),
  page: z.number().int().min(2),
  boundary: z.array(z.union([z.string(), z.number(), z.null()])).min(1),
  expires: z.number()
})
type Cursor = z.infer<typeof cursorSchema>
type CursorValue = Cursor['boundary'][number]

export type Pagination = {
  fetchLimit: number
  cursor?: Cursor
  finish: <Row>(rows: Row[], key: (row: Row) => CursorValue[]) => Promise<Row[]>
}

export const paginationQueryProperties = {
  cursor: t.Optional(
    t.String({
      description:
        'Set cursor=* to start browsing. Follow rel="next" in the Link response header. Each page reflects current data. Cursors expire after 24 hours.'
    })
  )
}

export const paginationHeaders = ['Link']

export const paginationDetail = {
  responses: {
    200: {
      description: 'One page of results',
      headers: {
        Link: {
          description: 'Next page, when available for this traversal.',
          schema: { type: 'string' as const }
        }
      }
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

const browseFilters = {
  'users:directory:v2': ['sort', 'dir'],
  'organizations:directory:v2': [
    'sort',
    'dir',
    'id',
    'slug',
    'plan',
    'displaycollections',
    'domain'
  ],
  'images:id:v1': ['georeferenced'],
  'maps:updated:v1': ['modifiedafter'],
  'maps:scale:v1': ['intersects', 'maxarea']
} satisfies Record<string, string[]>

type BrowseOrder = keyof typeof browseFilters
type ResponseSettings = { headers: Record<string, string | number> }

export async function readBrowsePage(
  request: Request,
  set: ResponseSettings,
  secret: string,
  options: {
    cursor?: string
    limit?: number
    getRole: (current: boolean) => Promise<UserRole>
    order?: BrowseOrder
    publicCache?: 'public-short' | 'public-medium'
  }
) {
  const {
    cursor,
    limit,
    getRole,
    order,
    publicCache = 'public-short'
  } = options
  if (cursor === undefined) {
    const userRole = needsElevatedLimitRole(limit)
      ? await getRole(false)
      : 'public'
    setCacheControl(
      set,
      userRole === 'public' ? publicCache : 'private-no-store'
    )
    return { userRole }
  }
  if (!order)
    throw new ResponseError(
      'Cursor pagination is unavailable for this query',
      400
    )
  const userRole = await getRole(true)
  const pagination = await createPagination(
    request,
    set,
    secret,
    userRole,
    order,
    publicCache
  )
  return { userRole, pagination }
}

export async function createPagination(
  request: Request,
  set: ResponseSettings,
  secret: string,
  userRole: UserRole,
  order: BrowseOrder,
  publicCache: 'public-short' | 'public-medium' = 'public-short'
): Promise<Pagination> {
  if (!secret) throw new ResponseError('Pagination is not configured', 503)
  const url = new URL(request.url)
  const parameters = [...url.searchParams]
  const limits = parameters.filter(([name]) => name.toLowerCase() === 'limit')
  const cursors = parameters.filter(([name]) => name.toLowerCase() === 'cursor')
  if (cursors.length !== 1) {
    throw new ResponseError('Supply exactly one cursor', 400)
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
  const allowed: readonly string[] = browseFilters[order]
  if (filters.some(([name]) => !allowed.includes(name.toLowerCase()))) {
    throw new ResponseError(
      'Cursor pagination is unavailable for these filters',
      400
    )
  }
  // Keep repeated parameters in request order: parsers may use the last value.
  // Case-insensitive grouping also preserves the order of aliases used by map queries.
  filters.sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()))
  // Domain separation keeps cursor signatures independent of authentication tokens.
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  )
  const signedBytes = (payload: string) =>
    encoder.encode(
      JSON.stringify([
        'allmaps-pagination-v2',
        url.origin,
        url.pathname,
        order,
        filters,
        payload
      ])
    )
  let cursor: Cursor | undefined
  if (cursors[0][1] !== '*') {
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
      cursor = cursorSchema.parse(JSON.parse(decoder.decode(decode(parts[0]))))
      if (cursor.expires <= Date.now()) invalidCursor()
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
  const pageUrl = new URL(url)
  for (const [name] of [...limits, ...cursors])
    pageUrl.searchParams.delete(name)
  pageUrl.searchParams.set('limit', String(limit))
  const nextLink = async (boundary: CursorValue[]) => {
    const payload = encode(
      encoder.encode(
        JSON.stringify({
          limit,
          page: page + 1,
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
    const target = new URL(pageUrl)
    target.searchParams.set('cursor', `${payload}.${signature}`)
    return `<${target.href}>; rel="next"`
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
    fetchLimit: page < maxPages ? limit + 1 : limit,
    cursor,
    async finish(rows, getKey) {
      if (rows.length <= limit) return rows
      if (page < maxPages)
        set.headers.Link = await nextLink(getKey(rows[limit - 1]))
      return rows.slice(0, limit)
    }
  }
}

// Drizzle's inferred row type omits extras selected conditionally.
export function cursorTimestamp(row: object): string {
  if ('cursorTimestamp' in row && typeof row.cursorTimestamp === 'string')
    return row.cursorTimestamp
  throw new Error('Missing timestamp for pagination cursor')
}

// Each supported order uses one direction for the entire key. PostgreSQL row
// comparisons retain timestamp precision and can seek on the compound index.
export function paginationWhere(
  pagination: Pagination,
  columns: SQLWrapper[],
  direction: 'asc' | 'desc'
): SQL | undefined {
  const boundary = pagination.cursor?.boundary
  if (!boundary) return
  if (boundary.length !== columns.length) invalidCursor()

  function seek(fields: SQLWrapper[], values: CursorValue[]) {
    const tuple = sql.join(fields, sql`, `)
    const key = sql.join(
      values.map((value) => sql`${value}`),
      sql`, `
    )
    return direction === 'desc'
      ? sql`(${tuple}) < (${key})`
      : sql`(${tuple}) > (${key})`
  }
  // Here sorts by scale DESC NULLS FIRST. After a null scale, finish the
  // tied null rows in map-key order before continuing into non-null scales.
  if (boundary[0] === null) {
    return sql`(${columns[0]} IS NOT NULL OR (${columns[0]} IS NULL AND ${seek(columns.slice(1), boundary.slice(1))}))`
  }
  return seek(columns, boundary)
}
