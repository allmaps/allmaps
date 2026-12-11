import { Elysia } from 'elysia'
import { describe, expect, test } from 'vitest'

import {
  clampLimit,
  getUserLimitRole,
  needsElevatedLimitRole
} from '@allmaps/api-shared'
import { MAX_PAGES } from '@allmaps/api-shared/tiers'
import { createBetterAuthPlugin } from '@allmaps/api-shared/elysia'
import {
  createMembershipDb,
  createTestAuth,
  env,
  sessionForRole
} from './helpers.js'

import { createImagesRoutes } from '../src/routes/images.js'

describe('query limits', () => {
  test.each([
    [null, 'public', 50],
    ['user', 'user', 100],
    ['collaborator', 'collaborator', 500],
    ['admin', 'admin', 500],
    ['owner', 'user', 100],
    ['unrecognized', 'user', 100]
  ] as const)(
    '%s resolves to %s with a maximum of %i',
    (role, expected, maximum) => {
      const user = role === null ? undefined : sessionForRole(role).user
      expect(getUserLimitRole(user)).toBe(expected)
      expect(clampLimit(2000, getUserLimitRole(user))).toBe(maximum)
    }
  )

  test.each([
    ['public', 50, 5],
    ['user', 100, 10],
    ['organizationPlanMember', 500, 100],
    ['collaborator', 500, 100],
    ['admin', 500, 100]
  ] as const)('uses the agreed limits for %s', (role, maximum, pages) => {
    expect(clampLimit(undefined, role)).toBe(50)
    expect(clampLimit(maximum, role)).toBe(maximum)
    expect(clampLimit(maximum + 1, role)).toBe(maximum)
    expect(MAX_PAGES[role]).toBe(pages)
  })

  test.each([
    [undefined, false],
    [50, false],
    [51, true],
    [100, true],
    [500, true]
  ] as const)('checks the caller role for limit %s', (limit, expected) => {
    expect(needsElevatedLimitRole(limit)).toBe(expected)
  })
})

test.each([
  ['user', null, 'user'],
  ['user', 'unsupported', 'user'],
  ['user', 'contributor', 'organizationPlanMember'],
  ['user', 'supporter', 'organizationPlanMember'],
  ['user', 'innovator', 'organizationPlanMember'],
  ['collaborator', null, 'collaborator'],
  ['admin', null, 'admin']
] as const)(
  'uses the organization limit for %s with plan %s',
  async (role, plan, expected) => {
    const { betterAuth } = createTestAuth(sessionForRole(role))
    const db = createMembershipDb(plan)
    const app = new Elysia()
      .decorate('db', db)
      .use(createBetterAuthPlugin(betterAuth))
      .get('/limit', ({ getOrganizationLimitRole }) =>
        getOrganizationLimitRole({ id: 'organization-id' })
      )
    const response = await app.handle(new Request('http://localhost/limit'))
    expect(await response.text()).toBe(expected)
    expect(db.select).toHaveBeenCalledTimes(role === 'user' ? 1 : 0)
  }
)

test('anonymous sessions get the public limit', () => {
  expect(
    getUserLimitRole({ id: 'anonymous', role: 'user', isAnonymous: true })
  ).toBe('public')
})

test.each([
  [null, 1000, 50],
  ['user', 1000, 100],
  ['collaborator', 1000, 500],
  ['admin', 1000, 500],
  ['admin', undefined, 50]
] as const)(
  'applies the image query limit for %s requesting %s',
  async (role, requested, maximum) => {
    const { betterAuth } = createTestAuth(role ? sessionForRole(role) : null)
    const db = createMembershipDb()
    const app = new Elysia()
      .decorate('db', db)
      .decorate('env', env)
      .use(createImagesRoutes(env, betterAuth))
    const url = new URL('/images', env.PUBLIC_REST_BASE_URL)
    if (requested !== undefined)
      url.searchParams.set('limit', String(requested))
    const response = await app.handle(new Request(url))
    expect(response.status).toBe(200)
    expect(db.query.images.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ limit: maximum })
    )
    expect(response.headers.get('Cache-Control')).toContain(
      maximum > 50 ? 'private' : 'public'
    )
  }
)

test.each([-1, 0, 0.5, NaN])(
  'rejects invalid bounded query limit %s',
  (limit) => {
    expect(() => clampLimit(limit)).toThrow('limit must be a positive integer')
  }
)
