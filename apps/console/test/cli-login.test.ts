import { describe, expect, test, vi } from 'vitest'
import { actions, load } from '../src/routes/cli/login/+page.server.js'

vi.mock('$lib/server/console-env.js', () => ({
  consoleEnv: { PUBLIC_REST_BASE_URL: 'https://api.allmaps.test' }
}))

function event(
  options: {
    signedIn?: boolean
    anonymous?: boolean
    code?: string
    decision?: string
  } = {}
) {
  const url = new URL('https://console.allmaps.test/cli/login')
  if (options.code !== undefined)
    url.searchParams.set('user_code', options.code)
  const body = new URLSearchParams({
    userCode: options.code ?? '',
    decision: options.decision ?? 'approve'
  })
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async (url) =>
      Response.json(
        url === 'https://api.allmaps.test/'
          ? { login: 'https://api.allmaps.test/login/github' }
          : { status: 'pending' }
      )
    )
  return {
    url,
    fetch,
    setHeaders: vi.fn(),
    request: new Request(url, {
      method: 'POST',
      headers: { cookie: 'browser-session=test', origin: url.origin },
      body
    }),
    locals: {
      getConsoleSession: vi.fn().mockResolvedValue(
        options.signedIn === false
          ? null
          : {
              user: {
                id: 'user',
                name: 'Test User',
                isAnonymous: options.anonymous ?? false
              }
            }
      )
    }
  }
}

async function page(request: ReturnType<typeof event>) {
  return await load(request as unknown as Parameters<typeof load>[0])
}
async function submit(request: ReturnType<typeof event>) {
  return await actions.default!(
    request as unknown as Parameters<NonNullable<typeof actions.default>>[0]
  )
}

describe('CLI approval page', () => {
  test.each([{ signedIn: false }, { anonymous: true }])(
    'requires browser sign-in and preserves the code (%j)',
    async (options) => {
      const request = event({ ...options, code: 'abcd-efgh' })
      await expect(page(request)).resolves.toMatchObject({
        user: null,
        userCode: 'ABCDEFGH'
      })
      expect(request.fetch).not.toHaveBeenCalled()
    }
  )

  test('validates the code with the browser cookie and displays an approval prompt', async () => {
    const request = event({ code: 'abcd-efgh' })
    await expect(page(request)).resolves.toMatchObject({
      userCode: 'ABCDEFGH',
      problem: null
    })
    const [url, options] = request.fetch.mock.calls[0]
    expect(url).toBe('https://api.allmaps.test/auth/device?user_code=ABCDEFGH')
    const headers = new Headers(options?.headers)
    expect(headers.get('cookie')).toBe('browser-session=test')
    expect(headers.get('origin')).toBe('https://api.allmaps.test')
    expect(options?.redirect).toBe('manual')
    expect(request.setHeaders).toHaveBeenCalledWith(
      expect.objectContaining({
        'cache-control': 'private, no-store',
        'referrer-policy': 'no-referrer'
      })
    )
    expect(request.fetch).toHaveBeenCalledTimes(1)
  })

  test('missing and malformed codes cannot trigger approval', async () => {
    const missing = event()
    await expect(page(missing)).resolves.toMatchObject({
      userCode: '',
      problem: null
    })
    const malformed = event({ code: '../invalid' })
    await expect(submit(malformed)).resolves.toMatchObject({ status: 400 })
    expect(malformed.fetch).not.toHaveBeenCalled()
  })

  test.each(['approve', 'deny'])(
    'submits an explicit %s decision',
    async (decision) => {
      const request = event({ code: 'ABCD-EFGH', decision })
      await expect(submit(request)).resolves.toEqual({
        completed: true,
        approved: decision === 'approve',
        problem: null
      })
      expect(request.fetch.mock.calls[1]).toEqual([
        `https://api.allmaps.test/auth/device/${decision}`,
        expect.objectContaining({
          method: 'POST',
          redirect: 'manual',
          body: JSON.stringify({ userCode: 'ABCDEFGH' })
        })
      ])
    }
  )

  test('stops at a redirect when verifying a device code', async () => {
    const request = event({ code: 'ABCDEFGH' })
    request.fetch.mockResolvedValue(Response.redirect('https://other.test/'))
    await expect(page(request)).resolves.toMatchObject({
      problem: 'Could not reach Allmaps. Try again.'
    })
    await expect(submit(request)).resolves.toMatchObject({
      status: 400,
      data: { completed: false }
    })
    expect(request.fetch).toHaveBeenCalledTimes(2)
  })

  test('does not report a redirected approval as successful', async () => {
    const request = event({ code: 'ABCDEFGH' })
    request.fetch
      .mockResolvedValueOnce(Response.json({ status: 'pending' }))
      .mockResolvedValueOnce(Response.redirect('https://other.test/', 307))
    await expect(submit(request)).resolves.toMatchObject({
      status: 400,
      data: { completed: false }
    })
  })

  test('requires sign-in again when the browser session expires before approval', async () => {
    const request = event({ signedIn: false, code: 'ABCDEFGH' })
    await expect(submit(request)).resolves.toMatchObject({ status: 401 })
    expect(request.fetch).not.toHaveBeenCalled()
  })

  test('does not approve an expired request or unsupported decision', async () => {
    const request = event({ code: 'ABCDEFGH' })
    request.fetch.mockResolvedValueOnce(Response.json({}, { status: 400 }))
    await expect(submit(request)).resolves.toMatchObject({
      status: 400,
      data: { completed: false }
    })
    expect(request.fetch).toHaveBeenCalledTimes(1)
    const invalid = event({ code: 'ABCDEFGH', decision: 'delete' })
    await expect(submit(invalid)).resolves.toMatchObject({ status: 400 })
    expect(invalid.fetch).not.toHaveBeenCalled()
  })

  test('shows API outages without exposing response details', async () => {
    const request = event({ code: 'ABCDEFGH' })
    request.fetch.mockRejectedValue(new Error('private upstream details'))
    await expect(page(request)).resolves.toMatchObject({
      problem: 'Could not reach Allmaps. Try again.'
    })
  })
})
