import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { GcpTransformer } from '@allmaps/transform'
import { ProjectedGcpTransformer } from '@allmaps/project'

import type { Map } from 'maplibre-gl'
import type { Point } from '@allmaps/types'

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === '../src/lib/shared/sync-views.js' &&
      context.parentURL === import.meta.url
    ) {
      return {
        url: new URL('../src/lib/shared/sync-views.ts', import.meta.url).href,
        shortCircuit: true
      }
    }
    return nextResolve(specifier, context)
  }
})
const { syncViews } = await import('../src/lib/shared/sync-views.js')
hooks.deregister()

type MoveListener = (event: { pairedMove?: boolean }) => void

// Linear screen coordinates with synchronous MapLibre-style move events.
function pane(center: Point, zoom: number) {
  const listeners = new Set<MoveListener>()
  let moves = 0
  const map = {
    getCenter: () => center,
    getZoom: () => zoom,
    getMinZoom: () => 0,
    getMaxZoom: () => 20,
    project([x, y]: Point) {
      const px = x * 2 ** zoom,
        py = y * 2 ** zoom
      return {
        x: px,
        y: py,
        sub: (p: { x: number; y: number }) => ({ x: px - p.x, y: py - p.y })
      }
    },
    unproject: ([x, y]: Point) => ({
      toArray: () => [x / 2 ** zoom, y / 2 ** zoom]
    }),
    jumpTo(view: { center: Point; zoom: number }, eventData = {}) {
      center = view.center
      zoom = view.zoom
      moves++
      listeners.forEach((fn) => fn(eventData))
    },
    on: (_: string, fn: MoveListener) => listeners.add(fn),
    off: (_: string, fn: MoveListener) => listeners.delete(fn)
  }
  return { map: map as unknown as Map, moves: () => moves, view: map }
}

const points: Point[] = [
  [0, 0],
  [1, 0],
  [0, 1]
]
const image = new GcpTransformer(
  points.map((resource) => ({ resource, geo: resource }))
)
const geo = new ProjectedGcpTransformer(
  points.map(([x, y]) => ({
    resource: [x, y],
    geo: [-122 + x / 100, 37 + y / 100]
  }))
)

test('sync follows both panes without echoing moves and removes listeners', () => {
  const a = pane([0, 0], 8),
    b = pane([0, 0], 3)
  const stop = syncViews(a.map, b.map, image, () => geo)
  const [lng, lat] = b.view.getCenter()
  assert.ok(Math.abs(lng + 122) < 1e-7 && Math.abs(lat - 37) < 1e-7)
  const zoom = b.view.getZoom()
  assert.ok(zoom > 14 && zoom < 15)
  a.view.jumpTo({ center: [1, 0], zoom: 9 })
  assert.ok(Math.abs(b.view.getZoom() - zoom - 1) < 1e-5)
  assert.ok(Math.abs(b.view.getCenter()[0] + 121.99) < 1e-7)
  b.view.jumpTo({ center: [-122, 37.01], zoom })
  const [x, y] = a.view.getCenter()
  assert.ok(Math.abs(x) < 1e-6 && Math.abs(y - 1) < 1e-6)
  assert.deepEqual([a.moves(), b.moves()], [2, 3])
  stop()
  a.view.jumpTo({ center: [0, 0], zoom: 8 })
  assert.equal(b.moves(), 3)
})

test('GCP selection preserves both recorded positions and subsequent moves sync', () => {
  const a = pane([0, 0], 8),
    b = pane([0, 0], 3)
  const stop = syncViews(a.map, b.map, image, () => geo)
  const selection = { pairedMove: true }
  a.view.jumpTo({ center: [1, 0], zoom: 8 }, selection)
  // The recorded location differs from the fitted position of [-121.99, 37].
  b.view.jumpTo({ center: [-121.98, 37], zoom: 15 }, selection)
  assert.deepEqual([a.moves(), b.moves()], [1, 2])
  assert.deepEqual(a.view.getCenter(), [1, 0])
  assert.deepEqual(b.view.getCenter(), [-121.98, 37])

  a.view.jumpTo({ center: [0, 0], zoom: 8 })
  assert.ok(Math.abs(b.view.getCenter()[0] + 122) < 1e-7)
  b.view.jumpTo({ center: [-122, 37.01], zoom: 15 })
  assert.ok(Math.abs(a.view.getCenter()[1] - 1) < 1e-6)
  stop()
})

test('paired extent fits keep their own zoom levels until navigation resumes', () => {
  const a = pane([0, 0], 8),
    b = pane([0, 0], 3)
  const stop = syncViews(a.map, b.map, image, () => geo)
  const fit = { pairedMove: true }
  // The two fits can finish at different times and scales.
  a.view.jumpTo({ center: [0, 0], zoom: 7 }, fit)
  b.view.jumpTo({ center: [-122, 37], zoom: 12 }, fit)
  a.view.jumpTo({ center: [0, 0], zoom: 6 }, fit)
  assert.deepEqual([a.moves(), b.moves()], [2, 2])
  assert.deepEqual([a.view.getZoom(), b.view.getZoom()], [6, 12])

  b.view.jumpTo({ center: [-122, 37.01], zoom: 13 })
  assert.ok(Math.abs(a.view.getCenter()[1] - 1) < 1e-6)
  stop()
})

test('ignore unavailable transforms and clamp the receiving zoom', () => {
  const a = pane([0, 0], 18),
    b = pane([0, 0], 2)
  let transform: ProjectedGcpTransformer | undefined
  const stop = syncViews(a.map, b.map, image, () => transform)
  assert.equal(b.moves(), 0)
  transform = geo
  a.view.jumpTo({ center: [0, 0], zoom: 18 })
  assert.equal(b.view.getZoom(), 20)
  transform = undefined
  a.view.jumpTo({ center: [1, 1], zoom: 8 })
  assert.equal(b.moves(), 1)
  stop()
})
