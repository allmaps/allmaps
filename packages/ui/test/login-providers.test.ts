import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetchLoginMethods } from '../src/lib/auth/login-methods.ts'

const api = 'https://api.example.org/'
const returnTo = 'https://viewer.example.org/?map=1#details'
const signal = new AbortController().signal

test('discovers typed login methods anonymously and preserves the return page', async () => {
  const methods = await fetchLoginMethods(
    api,
    returnTo,
    signal,
    async (url, init) => {
      assert.equal(String(url), api)
      assert.equal(init?.credentials, 'omit')
      assert.equal(init?.signal, signal)
      return Response.json({
        loginMethods: [
          { type: 'oauth', provider: 'google', url: '/login/google?locale=nl' },
          { type: 'oauth', provider: 'github', url: api + 'login/github' },
          { type: 'email-otp' }
        ]
      })
    }
  )
  const providers = methods.filter((method) => method.type === 'oauth')
  assert.deepEqual(methods[2], { type: 'email-otp' })
  assert.deepEqual(
    providers.map(({ provider }) => provider),
    ['google', 'github']
  )
  assert.equal(new URL(providers[0].url).searchParams.get('locale'), 'nl')
  for (const { url } of providers)
    assert.equal(new URL(url).searchParams.get('returnTo'), returnTo)
})

test('prefers the typed list and supports the older REST response', async () => {
  const login = api + 'login/github'
  assert.deepEqual(
    await fetchLoginMethods(api, returnTo, signal, async () =>
      Response.json({ loginMethods: [], login, emailOtpEnabled: true })
    ),
    []
  )
  assert.deepEqual(
    await fetchLoginMethods(api, returnTo, signal, async () =>
      Response.json({ login, loginProviders: [], emailOtpEnabled: true })
    ),
    [{ type: 'email-otp' }]
  )
  const [github] = await fetchLoginMethods(api, returnTo, signal, async () =>
    Response.json({ login })
  )
  assert.ok(github.type === 'oauth')
  assert.equal(github.provider, 'github')
  assert.equal(new URL(github.url).pathname, '/login/github')
})

test('reports an unavailable API separately from an empty provider list', async () => {
  await assert.rejects(
    fetchLoginMethods(
      api,
      returnTo,
      signal,
      async () => new Response(null, { status: 503 })
    ),
    /Could not load login methods/
  )
})
