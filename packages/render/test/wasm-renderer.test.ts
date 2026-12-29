import { expect, test, vi } from 'vitest'

import { WasmRenderer } from '../src/renderers/WasmRenderer.js'
import { Viewport } from '../src/viewport/Viewport.js'

test('rejects affine MLS before loading tiles for the WASM coefficient renderer', async () => {
  const fetchFn = vi.fn()
  const renderer = new WasmRenderer(
    {} as ConstructorParameters<typeof WasmRenderer>[0],
    { fetchFn }
  )
  const corners = [
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100]
  ]
  renderer.warpedMapList.addGeoreferencedMap(
    {
      version: 1,
      id: 'https://example.com/map',
      image: {
        uri: 'https://example.com/image',
        type: 'ImageService3',
        width: 100,
        height: 100
      },
      pixelMask: corners,
      gcps: corners.map(([x, y]) => ({
        image: [x, y],
        world: [x / 100, 1 - y / 100]
      }))
    },
    { transformationType: 'affineMls' }
  )
  const viewport = new Viewport([120, 120], [55000, 55000], 1000)
  await expect(renderer.render(viewport)).rejects.toThrow(/WASM.*affine MLS/)
  expect(fetchFn).not.toHaveBeenCalled()
})
