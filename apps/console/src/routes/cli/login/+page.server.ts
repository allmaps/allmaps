import { fail } from '@sveltejs/kit'
import { consoleEnv } from '$lib/server/console-env.js'
import type { Actions, PageServerLoad } from './$types.js'
import type { RequestEvent } from '@sveltejs/kit'

function normalizeCode(value: string | null) {
  const code = value?.trim().replace(/-/g, '').toUpperCase() ?? ''
  return /^[A-Z2-9]{8}$/.test(code) ? code : null
}

async function deviceRequest(
  event: RequestEvent,
  path: string,
  userCode: string
) {
  const headers = new Headers({
    cookie: event.request.headers.get('cookie') ?? '',
    origin: new URL(consoleEnv.PUBLIC_REST_BASE_URL).origin
  })
  const verify = path === '/device'
  if (!verify) headers.set('content-type', 'application/json')
  try {
    const response = await event.fetch(
      `${consoleEnv.PUBLIC_REST_BASE_URL}/auth${path}${verify ? `?user_code=${encodeURIComponent(userCode)}` : ''}`,
      {
        method: verify ? 'GET' : 'POST',
        headers,
        ...(verify ? {} : { body: JSON.stringify({ userCode }) }),
        // Reject redirects below to keep the cookie on the API origin.
        // The Console's Worker compatibility date lacks redirect: 'error'.
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000)
      }
    )
    if (response.status >= 300 && response.status < 400) return null
    return response
  } catch {
    return null
  }
}

async function browserUser(event: RequestEvent) {
  const session = await event.locals.getConsoleSession()
  return session?.user?.id && !session.user.isAnonymous ? session.user : null
}

export const load: PageServerLoad = async (event) => {
  event.setHeaders({
    'cache-control': 'private, no-store',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
    'content-security-policy': "frame-ancestors 'none'"
  })
  const rawCode = event.url.searchParams.get('user_code')
  const userCode = normalizeCode(rawCode)
  const user = await browserUser(event)
  if (!user) return { user, userCode: userCode ?? '', problem: null }
  if (!userCode) {
    return {
      user,
      userCode: '',
      problem: rawCode
        ? 'Enter the eight-character code shown in your terminal.'
        : null
    }
  }
  const response = await deviceRequest(event, '/device', userCode)
  if (!response)
    return { user, userCode, problem: 'Could not reach Allmaps. Try again.' }
  if (!response.ok)
    return {
      user,
      userCode,
      problem: 'This login code is invalid or expired. Run allmaps login again.'
    }
  const result: unknown = await response.json().catch(() => null)
  return {
    user,
    userCode,
    problem:
      result !== null &&
      typeof result === 'object' &&
      'status' in result &&
      result.status === 'pending'
        ? null
        : 'This login request has already been handled. Return to your terminal.'
  }
}

export const actions: Actions = {
  default: async (event) => {
    const form = await event.request.formData()
    const value = form.get('userCode')
    const userCode = normalizeCode(typeof value === 'string' ? value : null)
    if (!(await browserUser(event)))
      return fail(401, { completed: false, problem: 'Log in to continue.' })
    const decision = form.get('decision')
    if (!userCode || !['approve', 'deny'].includes(String(decision))) {
      return fail(400, { problem: 'Invalid login request.', completed: false })
    }
    // Verify with the signed-in session before approval, as required by Better Auth.
    const verification = await deviceRequest(event, '/device', userCode)
    if (!verification?.ok)
      return fail(400, {
        problem:
          'This login code is invalid or expired. Run allmaps login again.',
        completed: false
      })
    const response = await deviceRequest(event, `/device/${decision}`, userCode)
    if (!response?.ok)
      return fail(400, {
        problem:
          'Could not complete this login request. It may have expired or belong to another account.',
        completed: false
      })
    return { completed: true, approved: decision === 'approve', problem: null }
  }
}
