import { describe, expect, it } from 'vitest'
import { parseRestEnv } from '@allmaps/env/rest'
import { apiEnvironment } from '@allmaps/tools-apis'
import { postgresTarget, safeError } from '@allmaps/tools-setup'
import { createTestEnvironment } from './helpers/environment.ts'

const source = {
  ...createTestEnvironment(),
  DATABASE_URL: 'postgresql://developer:secret@database.invalid/maps',
  BETTER_AUTH_SECRET: 'test-only-authentication-secret'
}
const environment = (overrides: Record<string, string | undefined> = {}) =>
  apiEnvironment({ ...source, ...overrides }, 'postgres', 'unused-local-path')

describe('PostgreSQL target configuration', () => {
  it('requires DATABASE_URL and an explicit authentication secret', () => {
    expect(() => environment({ DATABASE_URL: undefined })).toThrow(
      'Set DATABASE_URL'
    )
    expect(() => environment({ BETTER_AUTH_SECRET: undefined })).toThrow(
      'Set BETTER_AUTH_SECRET'
    )
  })

  it.each([
    'not-a-url-secret',
    'https://developer:secret@database.invalid/maps',
    'postgresql://database.invalid/maps#secret'
  ])(
    'rejects invalid target %j without exposing credentials',
    (databaseUrl) => {
      try {
        postgresTarget(databaseUrl)
        expect.fail('Expected an invalid connection URL to be rejected')
      } catch (error) {
        expect((error as Error).message).toContain('DATABASE_URL')
        if (databaseUrl.includes('secret'))
          expect((error as Error).message).not.toContain('secret')
      }
    }
  )

  it('labels connections without credentials or query parameters', () => {
    const databaseUrl =
      'postgresql://developer:secret@database.invalid:5433/maps?password=another-secret&sslmode=require'
    expect(postgresTarget(databaseUrl)).toEqual({
      databaseUrl,
      label: 'database.invalid:5433/maps'
    })
    expect(safeError(new Error(`Failed to connect to ${databaseUrl}`))).toBe(
      'Failed to connect to [database connection]'
    )
  })

  it('keeps cookies separate for different PostgreSQL targets', () => {
    const cookie = environment().BETTER_AUTH_COOKIE_PREFIX
    for (const databaseUrl of [
      'postgresql://developer:secret@other.invalid/maps',
      'postgresql://developer:secret@database.invalid/other',
      'postgresql://another-role:secret@database.invalid/maps',
      `${source.DATABASE_URL}?options=endpoint%3Dother`
    ])
      expect(
        environment({ DATABASE_URL: databaseUrl }).BETTER_AUTH_COOKIE_PREFIX
      ).not.toBe(cookie)
    expect(cookie).not.toContain('secret')
  })

  it('ignores PostgreSQL settings in PGlite mode', () => {
    const env = apiEnvironment(
      createTestEnvironment({
        DATABASE_URL: 'not-a-postgres-url',
        DIRECT_DATABASE_URL: 'invalid'
      }),
      'pglite',
      'temporary-local-target'
    )
    expect(env.DATABASE_URL).toBe('postgresql://localhost/pglite')
    expect(parseRestEnv(env)).not.toHaveProperty('DIRECT_DATABASE_URL')
    expect(env.BETTER_AUTH_SECRET).toBeTruthy()
  })
})
