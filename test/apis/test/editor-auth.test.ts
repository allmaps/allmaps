// Lineage: anyone signed in with GitHub may edit; everyone else may only read.

import { createHmac, randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'

import * as authSchema from '@allmaps/db/schema/auth'
import { schema } from '@allmaps/db/schema'
import { AllmapsShareDB, createLiveServer } from '@allmaps/api-live'

import { allowTestPort } from './helpers/isolation.ts'
import { createTestContext, type TestContext } from './helpers/context.ts'

type Session = { cookie: string; userId: string }
// ShareDB's callback error, which is not a global Error
type ShareDbError = { message: string }

let context: TestContext
let origin: string
let github: Session
let google: Session
let anonymous: Session

async function createSession(
  user: { slug: string; isAnonymous?: boolean },
  account?: { providerId: string; accountId: string }
): Promise<Session> {
  const userId = randomUUID().replaceAll('-', '').slice(0, 16)
  await context.db.insert(authSchema.users).values({
    id: userId,
    fullName: user.slug,
    email: `${user.slug}@example.org`,
    emailVerified: true,
    slug: user.slug,
    isAnonymous: user.isAnonymous ?? false
  })
  if (account) {
    await context.db.insert(authSchema.accounts).values({
      id: randomUUID(),
      userId,
      ...account,
      updatedAt: new Date()
    })
  }

  // The same signed cookie better-auth sets after a real sign-in
  const authContext = await context.betterAuth.auth.$context
  const session = await authContext.internalAdapter.createSession(userId)
  const signature = createHmac('sha256', authContext.secret)
    .update(session.token)
    .digest('base64')
  const name = authContext.authCookies.sessionToken.name
  const value = encodeURIComponent(`${session.token}.${signature}`)
  return { cookie: `${name}=${value}`, userId }
}

function headers(session?: Session, requestOrigin = origin) {
  const headers = new Headers({ origin: requestOrigin })
  if (session) headers.set('cookie', session.cookie)
  return headers
}

beforeAll(async () => {
  context = await createTestContext()
  origin = new URL(context.env.BETTER_AUTH_URL).origin
  github = await createSession(
    { slug: 'octocat' },
    { providerId: 'github', accountId: '583231' }
  )
  google = await createSession(
    { slug: 'googler' },
    { providerId: 'google', accountId: 'g-1' }
  )
  anonymous = await createSession({ slug: 'anon', isAnonymous: true })
})

afterAll(async () => {
  await context?.close()
})

describe('getEditor', () => {
  it('returns the GitHub identity of a GitHub user', async () => {
    expect(await context.betterAuth.getEditor(headers(github))).toEqual({
      userId: github.userId,
      githubId: '583231',
      login: 'octocat',
      name: 'octocat'
    })
  })

  it.each([
    ['no session', undefined],
    ['an anonymous user', () => anonymous],
    ['a user without a GitHub account', () => google]
  ])('returns null for %s', async (_, session) => {
    expect(await context.betterAuth.getEditor(headers(session?.()))).toBeNull()
  })
})

describe('REST', () => {
  async function putImage(session?: Session) {
    return context.rest.handle(
      new Request(
        `${context.env.PUBLIC_REST_BASE_URL}/images/0123456789abcdef`,
        {
          method: 'PUT',
          headers: {
            ...Object.fromEntries(headers(session)),
            'content-type': 'application/json'
          },
          // Nothing listens here, so an accepted request fails afterwards
          body: JSON.stringify({ url: 'http://127.0.0.1:9/iiif/image' })
        }
      )
    )
  }

  it('refuses PUT /images from anyone not signed in with GitHub', async () => {
    for (const session of [undefined, anonymous, google]) {
      expect((await putImage(session)).status).toBe(401)
    }
  })

  it('lets a GitHub user past the PUT /images check', async () => {
    expect((await putImage(github)).status).not.toBe(401)
  })

  it('says in GET / whether the user can edit', async () => {
    const root = async (session: Session) =>
      (await (
        await context.rest.handle(
          new Request(`${context.env.PUBLIC_REST_BASE_URL}/`, {
            headers: headers(session)
          })
        )
      ).json()) as { user?: { canEdit: boolean } }

    expect((await root(github)).user?.canEdit).toBe(true)
    expect((await root(google)).user?.canEdit).toBe(false)
  })
})

describe('Live websocket edits', () => {
  let shareDb: AllmapsShareDB

  beforeAll(async () => {
    const authContext = await context.betterAuth.auth.$context
    shareDb = new AllmapsShareDB(
      { db: context.db },
      {
        auth: {
          getEditor: context.betterAuth.getEditor,
          isTrustedOrigin: async (value) => authContext.isTrustedOrigin(value)
        }
      }
    )
  })

  afterAll(async () => {
    await shareDb?.close()
  })

  // A client connection as if it came in over the websocket with these headers
  function create(requestHeaders: Headers) {
    const req = { headers: Object.fromEntries(requestHeaders) }
    const connection = shareDb.shareDb.connect(undefined, req)
    const docId = randomUUID()
    const doc = connection.get('images', docId)
    return new Promise<{ error?: ShareDbError; docId: string }>((resolve) => {
      doc.create({}, 'json1', (error) => {
        connection.close()
        resolve({ error: error ?? undefined, docId })
      })
    })
  }

  it.each([
    ['no session', () => headers()],
    ['an anonymous user', () => headers(anonymous)],
    ['a user without a GitHub account', () => headers(google)],
    [
      'a GitHub session from another site',
      () => headers(github, 'https://evil.example')
    ]
  ])('refuses edits from %s', async (_, requestHeaders) => {
    const { error } = await create(requestHeaders())
    expect(error?.message).toBe('Sign in with GitHub to edit')
  })

  it('accepts edits from a GitHub user and records who made them', async () => {
    const { error, docId } = await create(headers(github))
    expect(error).toBeUndefined()

    const [row] = await context.db
      .select({ operation: schema.ops.operation })
      .from(schema.ops)
      .where(eq(schema.ops.docId, docId))
    expect((row.operation as { m: unknown }).m).toMatchObject({
      userId: github.userId,
      githubId: '583231',
      login: 'octocat'
    })
  })

  it('still lets the server make edits', async () => {
    const doc = shareDb.connection.get('images', randomUUID())
    const error = await new Promise<ShareDbError | undefined>((resolve) =>
      doc.create({}, 'json1', (error) => resolve(error ?? undefined))
    )
    expect(error).toBeUndefined()
  })
})

describe('Live HTTP writes', () => {
  const token = 'a-test-token-of-at-least-16-chars'
  let server: ReturnType<typeof createLiveServer>
  let baseUrl: string

  beforeAll(async () => {
    const shareDb = new AllmapsShareDB({ db: context.db })
    server = createLiveServer(shareDb, {
      protectWrites: true,
      internalToken: token
    })
    await new Promise<void>((resolve) =>
      server.server.listen(0, '127.0.0.1', resolve)
    )
    const { port } = server.server.address() as AddressInfo
    allowTestPort(port)
    baseUrl = `http://127.0.0.1:${port}`
  })

  afterAll(async () => {
    server?.wss.close()
    await new Promise((resolve) => server?.server.close(resolve))
  })

  it.each([
    ['no token', undefined],
    ['a wrong token', 'Bearer not-the-right-token-at-all'],
    ['the token without Bearer', token]
  ])('refuses POST /maps with %s', async (_, authorization) => {
    const response = await fetch(`${baseUrl}/maps`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(authorization ? { authorization } : {})
      },
      body: '{}'
    })
    expect(response.status).toBe(401)
  })

  it('lets the right token past the check', async () => {
    const response = await fetch(`${baseUrl}/maps`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`
      },
      body: '{}'
    })
    // Past the token check, the empty body fails validation
    expect(response.status).not.toBe(401)
  })
})
