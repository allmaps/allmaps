import type { StatisticsOrganizations } from './types.js'

type Organization = StatisticsOrganizations['organizations'][number]
export type TreemapMetric = 'images' | 'maps'
export type TreemapTile = Organization & { key: string; other?: boolean }

export function createTreemapGroups(
  rows: Organization[],
  metric: TreemapMetric
) {
  const organizations = rows
    .flatMap((row) =>
      row.id !== null && row[metric] > 0 ? [{ ...row, key: row.id }] : []
    )
    .sort((a, b) => b[metric] - a[metric] || a.name.localeCompare(b.name))
  const unassigned = rows.find((row) => row.id === null && row[metric] > 0)

  return function groupAt(anchor: number, limit: number) {
    // Keep the rank we navigated to visible when the group size changes.
    const rank = Math.min(anchor, Math.max(0, organizations.length - 1))
    const offset = Math.floor(rank / limit) * limit
    const end = offset + limit
    const tiles: TreemapTile[] = organizations.slice(offset, end)

    if (end < organizations.length) {
      const other: TreemapTile = {
        key: 'other',
        other: true,
        id: null,
        name: `Other (${organizations.length - end})`,
        plan: null,
        images: 0,
        maps: 0,
        georeferencedImages: 0
      }
      for (let index = end; index < organizations.length; index++) {
        const row = organizations[index]
        other.images += row.images
        other.maps += row.maps
        other.georeferencedImages += row.georeferencedImages
      }
      tiles.push(other)
    }
    if (!offset && unassigned) tiles.push({ ...unassigned, key: 'unassigned' })

    return {
      tiles,
      previous: offset ? offset - limit : null,
      next: end < organizations.length ? end : null
    }
  }
}
