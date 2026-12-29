import { expect, test, vi } from 'vitest'

import { WasmRenderer } from '../src/renderers/WasmRenderer.js'
import { Viewport } from '../src/viewport/Viewport.js'

type WasmModule = ConstructorParameters<typeof WasmRenderer>[0]

function createMap(id: string) {
  const corners = [
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100]
  ]
  return {
    version: 1,
    id,
    image: {
      uri: id + '/image',
      type: 'ImageService3',
      width: 100,
      height: 100
    },
    pixelMask: corners,
    gcps: corners.map(([x, y]) => ({
      image: [x, y],
      world: [x / 100, 1 - y / 100]
    }))
  }
}

const viewport = new Viewport([120, 120], [55000, 55000], 1000)

test('rejects affine MLS before loading tiles for the WASM coefficient renderer', async () => {
  const fetchFn = vi.fn()
  const renderer = new WasmRenderer({} as WasmModule, { fetchFn })
  renderer.warpedMapList.addGeoreferencedMap(
    createMap('https://example.com/map'),
    {
      transformationType: 'affineMls'
    }
  )
  await expect(renderer.render(viewport)).rejects.toThrow(/WASM.*affine MLS/)
  expect(fetchFn).not.toHaveBeenCalled()
})

test('a hidden affine MLS map with cached tiles does not block visible maps', async () => {
  const rendered: number[] = []
  const wasm = {
    decode_jpeg_test: () => ({ width: 100, height: 100 }),
    RenderContext: class {
      set_interpolation() {}
      render_warped_tile_rgba(tile: Uint8Array) {
        rendered.push(tile[0])
      }
      rgba() {
        return new Uint8Array(4)
      }
    }
  } as unknown as WasmModule
  const renderer = new WasmRenderer(wasm, {
    outputFormat: 'rgba',
    fetchFn: async (input) => {
      const url = String(input)
      if (url.endsWith('/info.json')) {
        return Response.json({
          '@context': 'http://iiif.io/api/image/3/context.json',
          id: url.slice(0, -'/info.json'.length),
          type: 'ImageService3',
          protocol: 'http://iiif.io/api/image',
          profile: 'level2',
          width: 100,
          height: 100,
          tiles: [{ width: 100, scaleFactors: [1] }]
        })
      }
      // Tag each map's tile so we can tell which one reached the renderer.
      return new Response(new Uint8Array([url.includes('/first/') ? 1 : 2]))
    }
  })
  const maps = renderer.warpedMapList
  const first = maps.addGeoreferencedMap(createMap('https://example.com/first'))
  maps.addGeoreferencedMap(createMap('https://example.com/second'))
  await renderer.render(viewport)
  expect(rendered).toEqual([1, 2])

  rendered.length = 0
  maps.setMapsOptions([first], { visible: false })
  maps.setMapsOptions([first], { transformationType: 'affineMls' })
  expect(renderer.tileCache.getMapCachedTiles(first)).toHaveLength(1)
  await renderer.render(viewport)
  expect(rendered).toEqual([2])

  // Other hidden maps can still use their cached tiles while fading out.
  rendered.length = 0
  maps.setMapsOptions([first], { transformationType: 'polynomial' })
  await renderer.render(viewport)
  expect(rendered).toEqual([1, 2])
})
