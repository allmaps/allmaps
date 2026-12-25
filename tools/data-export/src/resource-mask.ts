import type { ApiMap } from '@allmaps/api-shared/types'

// Store each vertex in two bytes relative to the uncropped image.
export function encodeResourceMask({
  resource,
  resourceMask
}: Pick<ApiMap, 'resource' | 'resourceMask'>) {
  const { width, height } = resource
  if (
    !width ||
    !height ||
    width <= 0 ||
    height <= 0 ||
    !resourceMask ||
    resourceMask.length < 3
  )
    return
  const bytes = Buffer.alloc(resourceMask.length * 2)
  for (const [i, [x, y]] of resourceMask.entries()) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    bytes[2 * i] = Math.round(255 * Math.max(0, Math.min(1, x / width)))
    bytes[2 * i + 1] = Math.round(255 * Math.max(0, Math.min(1, y / height)))
  }
  return bytes.toString('base64url')
}
