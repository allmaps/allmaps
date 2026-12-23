import { closeRing, isClosed } from '@allmaps/stdlib'

import type { DbMap3 } from '@allmaps/db'

export function resourceMaskToWkt(mask: DbMap3['resourceMask']) {
  const ring = isClosed(mask) ? mask : closeRing(mask)
  if (ring.length < 4) return null

  return `POLYGON((${ring.map(([x, y]) => `${x} ${y}`).join(',')}))`
}
