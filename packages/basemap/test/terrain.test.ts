import { expect, it, vi } from 'vitest'
import type { Map } from 'maplibre-gl'
import { addTerrain, overlayLayerId, removeTerrain } from '../src/index.js'

vi.mock('maplibre-contour', () => ({
  default: {
    DemSource: class {
      sharedDemProtocolUrl = 'dem://tiles'
      setupMaplibre = vi.fn()
      contourProtocolUrl() {
        return 'contours://tiles'
      }
    }
  }
}))

// A source such as Explore's masks can still be fetching tiles after load.
function terrainMap(layer?: string) {
  const ready = Promise.withResolvers<void>()
  const map = {
    getSource: () => undefined,
    isStyleLoaded: () => false,
    getLayer: (id: string) => (id === layer ? { id } : undefined),
    once: vi.fn((event: string) => {
      if (event !== 'style.load')
        throw new Error('Map load will not fire again')
      return ready.promise
    }),
    addSource: vi.fn(),
    addLayer: vi.fn()
  }
  return {
    map: map as unknown as Map,
    loadStyle() {
      layer = 'water'
      ready.resolve()
    }
  }
}

it('handles the style loading while the contour module is importing', async () => {
  const { map, loadStyle } = terrainMap()
  const pending = addTerrain(map, { addProtocol: vi.fn() })
  expect(map.once).toHaveBeenCalledWith('style.load')
  loadStyle()
  await pending
  expect(map.addLayer).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'hillshade' }),
    'water'
  )
  expect(map.addLayer).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'contour-lines' }),
    'water'
  )
})

it('adds terrain to a loaded overlay while other sources are loading', async () => {
  const { map } = terrainMap(overlayLayerId)
  await addTerrain(map, { addProtocol: vi.fn() })
  expect(map.once).not.toHaveBeenCalled()
  expect(map.addLayer).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'hillshade' }),
    overlayLayerId
  )
})

it('honors cancellation while waiting for the style', async () => {
  const { map, loadStyle } = terrainMap()
  const pending = addTerrain(map, { addProtocol: vi.fn() })
  removeTerrain(map)
  loadStyle()
  await pending
  expect(map.addSource).not.toHaveBeenCalled()
  expect(map.addLayer).not.toHaveBeenCalled()
})
