import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { HereMarker, pinHeight } from '../src/components/HereMarker.js'

import type { Point, Size } from '@allmaps/types'

const size: Size = [1200, 630]
const color = { r: 255, g: 86, b: 186 }
const shadow = 'data:image/svg+xml;base64,SHADOW'

describe('Here postcard marker', () => {
  it('uses the full-size pin where it fits', () => {
    const markup = renderToStaticMarkup(
      HereMarker(color, [600, 315], size, 11, shadow)
    )

    expect(markup).toContain('<svg')
    expect(markup).toContain('width="120"')
    expect(markup).toContain('width="200"')
  })

  it.each([-11, 11])('fits a pin tilted %s° near the top edge', (rotation) => {
    const point: Point = [600, 109.5]
    const markup = renderToStaticMarkup(
      HereMarker(color, point, size, rotation, shadow)
    )
    const width = Number(markup.match(/<svg[^>]* width="([\d.]+)"/)?.[1])
    const top = Number(markup.match(/<svg[^>]*;top:([\d.]+)px/)?.[1])
    const height = (width / 120) * pinHeight
    const radians = (rotation * Math.PI) / 180
    const rotatedTop =
      point[1] -
      height * Math.cos(radians) -
      (width / 2) * Math.abs(Math.sin(radians))

    expect(width).toBeGreaterThan(48)
    expect(width).toBeLessThan(120)
    expect(top + height).toBeCloseTo(point[1])
    expect(rotatedTop).toBeCloseTo(16)
    expect(markup).toContain('transform-origin:bottom center')
  })

  it.each([
    { point: [600, 40] as Point, rotation: 11 },
    { point: [40, 315] as Point, rotation: -11 },
    { point: [1160, 315] as Point, rotation: 11 }
  ])('centers a dot on the location at $point', ({ point, rotation }) => {
    const markup = renderToStaticMarkup(
      HereMarker(color, point, size, rotation, shadow)
    )

    expect(markup).toContain('width="44" height="44"')
    expect(markup).toContain(`left:${point[0] - 22}px;top:${point[1] - 22}px`)
    expect(markup).toContain('stroke="white"')
    expect(markup).not.toContain(shadow)
  })
})
