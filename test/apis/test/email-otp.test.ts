import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createAuth } from '@allmaps/db/auth'
import { users, accounts, verifications } from '@allmaps/db/schema/auth'
import { lists } from '@allmaps/db/schema/lists'
import { createElysia } from '@allmaps/api-shared/elysia'
import { createApp } from '@allmaps/api-rest'
import { createTestContext, type TestContext } from './helpers/context.ts'
import { signInCodeEmail } from '../../../apis/rest/src/emails/render.ts'

describe('email OTP authentication', () => {
  let context: TestContext
  beforeAll(async () => {
    context = await createTestContext()
  })
  afterAll(async () => {
    await context?.close()
  })

  function configuration(emailOtpAdminOnly = false) {
    const messages: Array<{ email: string; otp: string; expiresIn: number }> =
      []
    const betterAuth = createAuth(context.env, context.db, {
      emailOtpAdminOnly,
      async sendSignInCode(message) {
        messages.push(message)
      }
    })
    async function request(path: string, body: Record<string, string>) {
      return betterAuth.auth.handler(
        new Request(`${context.env.BETTER_AUTH_URL}/auth${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        })
      )
    }
    return {
      betterAuth,
      messages,
      request,
      send: (email: string) =>
        request('/email-otp/send-verification-otp', { email, type: 'sign-in' }),
      verify: (email: string, otp: string) =>
        request('/sign-in/email-otp', { email, otp })
    }
  }

  it('only sends and accepts codes for existing admins in admin-only mode', async () => {
    const adminEmail = 'otp-admin@example.org'
    const regularEmail = 'otp-regular@example.org'
    const unknownEmail = 'otp-unknown@example.org'
    await context.db.insert(users).values([
      { id: 'otp-admin', email: adminEmail, fullName: 'Admin', role: 'admin' },
      { id: 'otp-regular', email: regularEmail, fullName: 'User', role: 'user' }
    ])

    // Code issuance before a rollout restriction, or before an admin demotion.
    const unrestricted = configuration()
    expect((await unrestricted.send(regularEmail)).status).toBe(200)
    expect((await unrestricted.send(unknownEmail)).status).toBe(200)
    // Let the send cooldown expire while the issued codes are still valid.
    await context.db
      .update(verifications)
      .set({ expiresAt: new Date(0) })
      .where(eq(verifications.value, 'send-cooldown'))

    const { send, verify, messages } = configuration(true)
    for (const [index, email] of [regularEmail, unknownEmail].entries()) {
      const response = await send(email)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ success: true })
      expect(
        (await verify(email, unrestricted.messages[index].otp)).status
      ).toBe(400)
    }
    expect(messages).toHaveLength(0)
    expect((await send(' OTP-Admin@Example.org ')).status).toBe(200)
    expect(messages).toHaveLength(1)
    expect(messages[0].email).toBe(adminEmail)
    const signedIn = await verify(adminEmail, messages[0].otp)
    expect(signedIn.status).toBe(200)
    expect((await signedIn.json()).user.id).toBe('otp-admin')
  })

  it('creates a verified user, slug and Starred list and records the login method', async () => {
    const { send, verify, messages } = configuration()
    expect((await send(' New-User@Example.org ')).status).toBe(200)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({
      email: 'new-user@example.org',
      expiresIn: 600
    })
    expect(messages[0].otp).toMatch(/^\d{6}$/)
    const stored = await context.db
      .select()
      .from(verifications)
      .where(eq(verifications.identifier, 'sign-in-otp-new-user@example.org'))
    expect(stored).toHaveLength(1)
    expect(stored[0].value).not.toContain(messages[0].otp)
    const response = await verify('NEW-USER@example.org', messages[0].otp)
    expect(response.status).toBe(200)
    const { user } = await response.json()
    expect(user).toMatchObject({
      email: 'new-user@example.org',
      emailVerified: true,
      name: 'Allmaps user'
    })
    expect(user.slug).toMatch(/^user-[a-z0-9]+$/)
    expect(
      response.headers
        .getSetCookie()
        .some((cookie) =>
          cookie.startsWith('allmaps.last_login.localhost=email-otp;')
        )
    ).toBe(true)
    const starred = await context.db
      .select()
      .from(lists)
      .where(eq(lists.userId, user.id))
    expect(starred).toHaveLength(1)
    expect(starred[0].name).toBe('Starred')
    expect(
      (await verify('new-user@example.org', messages[0].otp)).status
    ).not.toBe(200)
  })

  it('signs into the existing GitHub user without duplicating the profile or lists', async () => {
    const id = 'otp-github-user'
    const email = 'github-otp@example.org'
    await context.db.insert(users).values({
      id,
      email,
      fullName: 'Original name',
      slug: 'original-slug',
      emailVerified: true
    })
    await context.db.insert(accounts).values({
      id: 'otp-github-account',
      userId: id,
      providerId: 'github',
      accountId: 'github-123'
    })
    await context.db
      .insert(lists)
      .values({ id: 'otp-original-list', userId: id, name: 'Original list' })
    const { send, verify, messages } = configuration()
    await send(email)
    const response = await verify(email, messages[0].otp)
    expect(response.status).toBe(200)
    expect((await response.json()).user).toMatchObject({
      id,
      name: 'Original name',
      slug: 'original-slug'
    })
    expect(
      await context.db.select().from(users).where(eq(users.email, email))
    ).toHaveLength(1)
    expect(
      await context.db.select().from(lists).where(eq(lists.userId, id))
    ).toHaveLength(1)
    expect(
      await context.db.select().from(accounts).where(eq(accounts.userId, id))
    ).toHaveLength(1)
  })

  it('limits concurrent sends across auth instances without invalidating the received code', async () => {
    const first = configuration()
    const second = configuration()
    const email = 'cooldown@example.org'
    const responses = await Promise.all([first.send(email), second.send(email)])
    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 429
    ])
    const messages = [...first.messages, ...second.messages]
    expect(messages).toHaveLength(1)
    expect((await first.verify(email, messages[0].otp)).status).toBe(200)
  })

  it('accepts a code only once when two verifications race', async () => {
    const { send, verify, messages } = configuration()
    const email = 'concurrent-verify@example.org'
    await send(email)
    const responses = await Promise.all([
      verify(email, messages[0].otp),
      verify(email, messages[0].otp)
    ])
    expect(
      responses.filter((response) => response.status === 200)
    ).toHaveLength(1)
  })

  it('limits sends by the trusted Cloudflare client IP', async () => {
    const { auth } = createAuth(context.env, context.db, {
      rateLimitEnabled: true,
      ipAddressHeaders: ['cf-connecting-ip'],
      async sendSignInCode() {}
    })
    async function request(number: number, ip = '203.0.113.190') {
      return auth.handler(
        new Request(
          `${context.env.BETTER_AUTH_URL}/auth/email-otp/send-verification-otp`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'cf-connecting-ip': ip
            },
            body: JSON.stringify({
              email: `ip-limit-${number}@example.org`,
              type: 'sign-in'
            })
          }
        )
      )
    }
    for (let number = 0; number < 3; number++) {
      expect((await request(number)).status).toBe(200)
    }
    expect((await request(3)).status).toBe(429)
    expect((await request(4, '203.0.113.191')).status).toBe(200)
  })

  it('allows a fresh send after the mailbox cooldown has elapsed', async () => {
    const { send, verify, messages } = configuration()
    const email = 'resend@example.org'
    await send(email)
    await context.db
      .update(verifications)
      .set({ expiresAt: new Date(0) })
      .where(eq(verifications.value, 'send-cooldown'))
    expect((await send(email)).status).toBe(200)
    expect(messages).toHaveLength(2)
    expect((await verify(email, messages[1].otp)).status).toBe(200)
  })

  it('rejects an expired code', async () => {
    const { send, verify, messages } = configuration()
    const email = 'expired@example.org'
    await send(email)
    await context.db
      .update(verifications)
      .set({ expiresAt: new Date(0) })
      .where(eq(verifications.identifier, `sign-in-otp-${email}`))
    expect((await verify(email, messages[0].otp)).status).not.toBe(200)
  })

  it('locks the code after five incorrect guesses', async () => {
    const { send, verify, messages } = configuration()
    const email = 'guesses@example.org'
    await send(email)
    const incorrect = messages[0].otp === '000000' ? '111111' : '000000'
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await verify(email, incorrect)).status).not.toBe(200)
    }
    expect((await verify(email, messages[0].otp)).status).not.toBe(200)
  })

  it('does not enable password-reset or other email OTP flows', async () => {
    const { request, messages } = configuration()
    expect(
      (
        await request('/email-otp/send-verification-otp', {
          email: 'unsupported@example.org',
          type: 'forget-password'
        })
      ).status
    ).toBe(400)
    expect(
      (
        await request('/email-otp/request-password-reset', {
          email: 'unsupported@example.org'
        })
      ).status
    ).toBe(404)
    expect(messages).toHaveLength(0)
  })

  it('advertises email login only when a sender has been supplied', async () => {
    async function metadata(betterAuth: ReturnType<typeof createAuth>) {
      const app = createElysia<typeof context.env>()
        .decorate('env', context.env)
        .decorate('db', context.db)
        .use(createApp(context.env, betterAuth))
        .compile()
      return (
        await app.handle(new Request(`${context.env.PUBLIC_REST_BASE_URL}/`))
      ).json()
    }
    const enabled = await metadata(configuration().betterAuth)
    expect(enabled.loginMethods).toContainEqual({ type: 'email-otp' })
    expect(enabled).not.toHaveProperty('emailOtpEnabled')
    const disabled = await metadata(context.betterAuth)
    expect(disabled.loginMethods).not.toContainEqual({ type: 'email-otp' })
  })

  it('propagates delivery failures instead of reporting a successful send', async () => {
    const { auth } = createAuth(context.env, context.db, {
      async sendSignInCode() {
        throw new Error('Simulated delivery failure')
      }
    })
    const response = await auth.handler(
      new Request(
        `${context.env.BETTER_AUTH_URL}/auth/email-otp/send-verification-otp`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'delivery@example.org',
            type: 'sign-in'
          })
        }
      )
    )
    expect(response.status).toBe(503)
  })
})

it('renders the shared layout and escapes dynamic email content', () => {
  const message = signInCodeEmail({ otp: '<script>&"', expiresInMinutes: 10 })
  expect(message.html).toContain('Your Allmaps sign-in code')
  expect(message.html).toContain(
    'https://files.allmaps.org/images/allmaps-logo.png'
  )
  expect(message.html).toMatch(
    /<tr>\s*<td[^>]*>\s*<img[^>]*allmaps-logo\.png[^>]*alt=""[^>]*>\s*<\/td>\s*<td[^>]*>\s*<h1[^>]*>\s*Sign in to Allmaps\s*<\/h1>/
  )
  expect(message.html).toContain('Geograph, Arial, Helvetica, sans-serif')
  expect(message.html).not.toContain('Explore historical maps')
  expect(message.html).toMatch(/<span\b[^>]*>&lt;script&gt;&amp;&quot;<\/span>/)
  expect(message.html).not.toContain('<script>')
  expect(message.html).not.toContain('{{')
  expect(message.html).not.toContain('mj-include denied')
  expect(message.text).toContain('expires in 10 minutes')
})

it.each([
  ['Develop', 'Develop'],
  ['Localhost', 'Localhost'],
  ['QA & <Internal>', 'QA &amp; &lt;Internal&gt;']
])('uses the configured email banner %s', (bannerText, escapedText) => {
  const message = signInCodeEmail({
    otp: '123456',
    expiresInMinutes: 10,
    bannerText
  })
  expect(message.subject).toBe(`[${bannerText}] Your Allmaps sign-in code`)
  expect(message.html).toContain(`>${escapedText}</div>`)
  expect(message.text.startsWith(`${bannerText}\n\n`)).toBe(true)
})

it.each([undefined, ''])(
  'omits the banner when its text is %s',
  (bannerText) => {
    const message = signInCodeEmail({
      otp: '123456',
      expiresInMinutes: 10,
      bannerText
    })
    expect(message.subject).toBe('Your Allmaps sign-in code')
    expect(message.html).not.toContain('#fff3d4')
    expect(message.text).toBe(
      signInCodeEmail({ otp: '123456', expiresInMinutes: 10 }).text
    )
  }
)
