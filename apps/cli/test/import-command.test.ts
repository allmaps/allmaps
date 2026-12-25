import { afterEach, expect, test, vi } from 'vitest'

import { importIiif } from '../src/commands/import.ts'
import * as auth from '../src/lib/auth.ts'

const apiUrl = 'https://api.example'
const sourceUrl = 'https://publisher.example/manifest'
const token = 'test-session-token'
const createCliAuth = auth.createCliAuth

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function useSavedLogin(savedToken: string | null) {
  const store = {
    read: vi.fn(async () => savedToken),
    write: vi.fn(),
    remove: vi.fn()
  }
  vi.spyOn(auth, 'createCliAuth').mockImplementation((api) =>
    createCliAuth(api, { store })
  )
  return store
}

test.each([
  { id: sourceUrl, type: 'Manifest' },
  { '@id': sourceUrl, '@type': 'sc:Manifest' }
])(
  'imports a single manifest using the saved session and requested organization',
  async (manifest) => {
    const store = useSavedLogin(token)
    const canonicalUrl = 'https://canonical.example/manifest'
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          user: { id: 'owner' },
          session: { expiresAt: '2030-01-01T00:00:00.000Z' }
        })
      )
      .mockResolvedValueOnce(
        Response.json(
          'id' in manifest
            ? { ...manifest, id: canonicalUrl }
            : { ...manifest, '@id': canonicalUrl }
        )
      )
      .mockResolvedValueOnce(
        Response.json({ id: 'imported', uri: canonicalUrl })
      )
    vi.stubGlobal('fetch', fetchFn)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await importIiif().parseAsync(
      [sourceUrl, '--api-url', apiUrl, '--organization', 'organization-1'],
      { from: 'user' }
    )
    expect(store.read).toHaveBeenCalledWith(apiUrl)
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      `${apiUrl}/auth/get-session`,
      sourceUrl,
      `${apiUrl}/organizations/organization-1/manifests`
    ])
    expect(fetchFn.mock.calls[1][1]?.headers).toBeUndefined()
    const request = fetchFn.mock.calls[2][1]
    expect(new Headers(request?.headers).get('authorization')).toBe(
      `Bearer ${token}`
    )
    expect(request?.redirect).toBe('error')
    expect(JSON.parse(String(request?.body))).toEqual({ url: sourceUrl })
  }
)

test('asks for login before contacting the publisher or submitting a manifest', async () => {
  useSavedLogin(null)
  const fetchFn = vi.fn()
  vi.stubGlobal('fetch', fetchFn)
  await expect(
    importIiif().parseAsync([sourceUrl], { from: 'user' })
  ).rejects.toThrow('allmaps login')
  expect(fetchFn).not.toHaveBeenCalled()
})

test('dry-run prints only selected URLs and skips the credential store', async () => {
  const store = useSavedLogin(null)
  const fetchFn = vi.fn(async () =>
    Response.json({
      id: sourceUrl,
      type: 'Collection',
      items: [1, 2].map((n) => ({ id: `${sourceUrl}/${n}`, type: 'Manifest' }))
    })
  )
  vi.stubGlobal('fetch', fetchFn)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const stdout = vi.spyOn(console, 'log').mockImplementation(() => {})
  await importIiif().parseAsync([sourceUrl, '--dry-run', '--limit', '1'], {
    from: 'user'
  })
  expect(store.read).not.toHaveBeenCalled()
  expect(fetchFn).toHaveBeenCalledTimes(1)
  expect(stdout.mock.calls).toEqual([[`${sourceUrl}/1`]])
})

test('counts equivalent manifest URLs only once toward --limit', async () => {
  const ids = [
    'https://EXAMPLE.org/a',
    'https://example.org/a',
    'https://example.org/b',
    'https://example.org/c'
  ]
  vi.stubGlobal('fetch', async () =>
    Response.json({
      id: sourceUrl,
      type: 'Collection',
      items: ids.map((id) => ({ id, type: 'Manifest' }))
    })
  )
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const stdout = vi.spyOn(console, 'log').mockImplementation(() => {})

  await importIiif().parseAsync([sourceUrl, '--dry-run', '--limit', '2'], {
    from: 'user'
  })

  expect(stdout.mock.calls).toEqual([
    ['https://example.org/a'],
    ['https://example.org/b']
  ])
})
