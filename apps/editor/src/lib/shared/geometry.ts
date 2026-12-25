import type { DbMap } from '$lib/types/maps.js'

import { getResourceMask } from '$lib/shared/maps.js'

export function getMaskExtent(map: DbMap) {
  const resourceMask = getResourceMask(map)
  const xs = resourceMask.map((point) => point[0])
  const ys = resourceMask.map((point) => point[1])

  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)

  const minY = Math.min(...ys)
  const maxY = Math.max(...ys)

  return [
    [minX, maxX],
    [minY, maxY]
  ]
}

export function getMaskDimensions(map: DbMap) {
  const maskExtent = getMaskExtent(map)

  return [
    maskExtent[0][1] - maskExtent[0][0],
    maskExtent[1][1] - maskExtent[1][0]
  ]
}
