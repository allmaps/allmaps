import { describe, expect, it } from 'vitest'
import { createTreemapGroups } from '../src/lib/statistics-treemap.js'

function organization(name: string, images: number, maps: number) {
  return {
    id: name,
    name,
    plan: null,
    images,
    maps,
    georeferencedImages: Math.min(images, maps)
  }
}

const unassigned = { ...organization('Unassigned', 50, 20), id: null }

describe('organization treemap', () => {
  it('orders by the selected metric, breaks ties by name and skips empty tiles', () => {
    const rows = [
      organization('B', 5, 3),
      organization('A', 5, 0),
      organization('C', 0, 7)
    ]
    const images = createTreemapGroups(rows, 'images')(0, 10)
    const maps = createTreemapGroups(rows, 'maps')(0, 10)
    expect(images.tiles.map((tile) => tile.key)).toEqual(['A', 'B'])
    expect(maps.tiles.map((tile) => tile.key)).toEqual(['C', 'B'])
    expect(rows.map((row) => row.id)).toEqual(['B', 'A', 'C'])
  })

  it('sums only the remaining organizations and keeps unassigned counts at the top level', () => {
    const groupAt = createTreemapGroups(
      [
        unassigned,
        organization('A', 9, 6),
        organization('B', 5, 2),
        organization('C', 3, 4)
      ],
      'images'
    )
    const first = groupAt(0, 1)
    expect(first.tiles.map((tile) => tile.key)).toEqual([
      'A',
      'other',
      'unassigned'
    ])
    expect(first.tiles[1]).toMatchObject({
      name: 'Other',
      images: 8,
      maps: 6,
      georeferencedImages: 5,
      otherCount: 2
    })
    expect(groupAt(1, 1).tiles.map((tile) => tile.key)).toEqual(['B', 'other'])
    expect(groupAt(1, 1).tiles[1].otherCount).toBe(1)
    expect(groupAt(2, 1)).toMatchObject({
      tiles: [{ key: 'C' }],
      next: null,
      previous: 1
    })
  })

  it('handles empty snapshots and snapshots with only unassigned images', () => {
    expect(createTreemapGroups([], 'images')(0, 10)).toEqual({
      tiles: [],
      previous: null,
      next: null
    })
    expect(createTreemapGroups([unassigned], 'images')(0, 10).tiles).toEqual([
      { ...unassigned, key: 'unassigned' }
    ])
    expect(
      createTreemapGroups([{ ...unassigned, maps: 0 }], 'maps')(0, 10).tiles
    ).toEqual([])
  })

  const rows = Array.from({ length: 63 }, (_, index) =>
    organization(String(index), 63 - index, 1)
  )
  const groupAt = createTreemapGroups(rows, 'images')
  it.each([
    [25, 10],
    [10, 25]
  ])(
    'keeps the anchor visible and visits each organization once after resizing from %i to %i',
    (before, after) => {
      const anchor = groupAt(0, before).next!
      const resized = groupAt(anchor, after)
      expect(resized.tiles.map((tile) => tile.id)).toContain(rows[anchor].id)
      const ids = (group: typeof resized) =>
        group.tiles.filter((tile) => !tile.otherCount).map((tile) => tile.id)
      const visited = ids(resized)
      let group = resized
      while (group.previous !== null) {
        group = groupAt(group.previous, after)
        visited.unshift(...ids(group))
      }
      group = resized
      while (group.next !== null) {
        group = groupAt(group.next, after)
        visited.push(...ids(group))
      }
      expect(visited).toEqual(rows.map((row) => row.id))
    }
  )

  it('keeps the last group in range when a snapshot shrinks', () => {
    expect(groupAt(75, 25)).toMatchObject({ previous: 25, next: null })
    expect(groupAt(75, 25).tiles[0].id).toBe('50')
  })
})
