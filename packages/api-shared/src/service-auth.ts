import { timingSafeEqual } from 'node:crypto'

export function matchesServiceAuthorization(
  authorization: string | null | undefined,
  secret: string
) {
  const actual = Buffer.from(authorization ?? '')
  const expected = Buffer.from(`Bearer ${secret}`)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export function serviceBaseUrl(baseUrl: string) {
  const url = new URL(baseUrl)
  const localHttp =
    url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (
    (url.protocol !== 'https:' && !localHttp) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    return undefined
  }

  return url
}
