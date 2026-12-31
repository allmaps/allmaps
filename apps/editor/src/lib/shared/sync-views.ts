import type { Map, MapMovementEvent } from 'maplibre-gl'
import type { GcpTransformer } from '@allmaps/transform'
import type { ProjectedGcpTransformer } from '@allmaps/project'
import type { Point } from '@allmaps/types'

type ViewMoveEvent = MapMovementEvent & { gcpSelection?: boolean }

// The two maps use different coordinate systems. Measure the local scale
// of the transformation in screen pixels, independent of either bearing.
function getView(source: Map, target: Map, transform: (point: Point) => Point) {
  const origin = source.project(source.getCenter())
  function convert(x: number, y: number) {
    const point = source.unproject([origin.x + x, origin.y + y]).toArray()
    return transform(point)
  }

  const center: Point = convert(0, 0)
  if (!center.every(Number.isFinite) || Math.abs(center[1]) > 90) return

  const p = target.project(center)
  const u = target.project(convert(1, 0)).sub(p)
  const v = target.project(convert(0, 1)).sub(p)
  const area = Math.abs(u.x * v.y - u.y * v.x)
  if (!Number.isFinite(area) || area === 0) return

  const zoom = target.getZoom() - Math.log2(area) / 2
  return {
    center,
    zoom: Math.max(target.getMinZoom(), Math.min(target.getMaxZoom(), zoom))
  }
}

export function syncViews(
  resource: Map,
  geo: Map,
  image: GcpTransformer,
  getGeo: () => ProjectedGcpTransformer | undefined
) {
  let updating = false
  function update(forward: boolean, event?: ViewMoveEvent) {
    if (updating || event?.gcpSelection) return
    const map = getGeo()
    if (!map) return

    let view
    try {
      view = forward
        ? getView(resource, geo, (point) =>
            map.transformToGeo(image.transformToResource(point))
          )
        : getView(geo, resource, (point) =>
            image.transformToGeo(
              map.transformToResource(map.lonLatToProjection(point))
            )
          )
    } catch {
      // A temporarily degenerate set of control points may not be invertible.
      return
    }
    if (!view) return
    updating = true
    try {
      const target = forward ? geo : resource
      target.jumpTo(view)
    } finally {
      updating = false
    }
  }

  const moveGeo = (event: ViewMoveEvent) => update(true, event)
  const moveResource = (event: ViewMoveEvent) => update(false, event)
  update(true)
  resource.on('move', moveGeo)
  geo.on('move', moveResource)
  return () => {
    resource.off('move', moveGeo)
    geo.off('move', moveResource)
  }
}
