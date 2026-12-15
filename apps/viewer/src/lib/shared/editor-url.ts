import * as env from '$app/env/public'

export function getEditorUrl(
  path: '/images' | '/mask',
  params: { url: string; image?: string }
) {
  const url = new URL(path, env.PUBLIC_EDITOR_BASE_URL)
  url.search = new URLSearchParams(params).toString()
  return url.href
}
