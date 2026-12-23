import { isClosed, isEqualPoint } from '@allmaps/stdlib'

import type { Point, ResourceMask } from '$lib/types/maps.js'

export function openResourceMask(mask: ResourceMask): ResourceMask {
  let end = mask.length
  while (end > 1 && isEqualPoint(mask[0], mask[end - 1])) {
    end--
  }
  return end === mask.length ? mask : mask.slice(0, end)
}

type PointDifference = {
  index: number
  operation: 'insert' | 'replace' | 'remove'
  point: Point
}

export function resourceMaskDifference(
  oldPolygon: Point[],
  newPolygon: Point[]
):
  | PointDifference
  | { operation: 'replaceMask'; resourceMask: ResourceMask }
  | undefined {
  // A legacy closing vertex would shift the length comparison by one.
  // Save the edit and remove the closure in a single document operation.
  if (isClosed(oldPolygon)) {
    return { operation: 'replaceMask', resourceMask: newPolygon }
  }

  const minLength = Math.min(oldPolygon.length, newPolygon.length)

  let index = 0
  for (index; index < minLength; index++) {
    if (!isEqualPoint(oldPolygon[index], newPolygon[index])) {
      break
    }
  }

  const lengthDifference = Math.abs(oldPolygon.length - newPolygon.length)
  if (lengthDifference > 1) {
    throw new Error('Only one point can be added, removed or changed at a time')
  }

  if (oldPolygon.length < newPolygon.length) {
    // point inserted
    return {
      index,
      operation: 'insert',
      point: newPolygon[index]
    }
  } else if (oldPolygon.length > newPolygon.length) {
    // point removed
    return {
      index,
      operation: 'remove',
      point: oldPolygon[index]
    }
  } else if (index < minLength) {
    // point updated
    return {
      index,
      operation: 'replace',
      point: newPolygon[index]
    }
  }
}
