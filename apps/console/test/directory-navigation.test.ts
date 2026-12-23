import { beforeEach, expect, it, vi } from 'vitest'
import {
  directoryBack,
  directoryDetail
} from '../src/lib/directory-navigation.js'

const page = vi.hoisted(() => ({
  url: new URL('http://localhost/'),
  state: {} as App.PageState
}))

vi.mock('$app/state', () => ({ page }))
vi.mock('$app/navigation', () => ({
  pushState: vi.fn(),
  replaceState: vi.fn()
}))
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }))

beforeEach(() => {
  page.state = {}
  page.url = new URL('http://localhost/')
})

it('returns from an organization to the latest shallow Domains filters even after reload', () => {
  page.url = new URL('/domains?q=old', page.url)
  const query =
    'sort=domain&dir=desc&q=A%26B+Library&kind=manifest&link=linked&page=3'
  page.state.directoryQuery = query
  const href = directoryDetail('/organizations/123', '/domains')
  page.url = new URL(href, page.url)
  page.state = {}
  expect(directoryBack('/organizations', true)).toEqual({
    path: '/domains',
    href: '/domains?' + query
  })
})

it.each(['/users', '/organizations'] as const)(
  'returns to the same page in %s',
  (path) => {
    page.url = new URL(path + '?sort=name&page=2', page.url)
    const href = directoryDetail(`${path}/123`, path)
    page.url = new URL(href, page.url)
    expect(directoryBack(path).href).toBe(path + '?sort=name&page=2')
  }
)

it('keeps Domains as the origin after clearing the last filter', () => {
  page.url = new URL('/domains?link=linked', page.url)
  page.state.directoryQuery = ''
  page.url = new URL(
    directoryDetail('/organizations/123', '/domains'),
    page.url
  )
  expect(directoryBack('/organizations', true).href).toBe('/domains')
})

it('uses the default directory on direct links and rejects unavailable or unknown origins', () => {
  expect(directoryBack('/organizations', true).href).toBe('/organizations')
  page.url.search = '?from=domains&page=2'
  expect(directoryBack('/organizations').href).toBe('/organizations')
  expect(directoryBack('/users').href).toBe('/users')
  page.url.search = '?from=https://example.com&q=unrelated'
  expect(directoryBack('/organizations', true).href).toBe('/organizations')
})
