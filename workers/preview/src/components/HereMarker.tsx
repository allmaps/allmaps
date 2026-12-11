import tinycolor from 'tinycolor2'

import { Pin } from './Pin.js'

import type { Point, Size } from '@allmaps/types'
import type { Color } from '../shared/types.js'

const pinWidth = 120
export const pinHeight = (315 / 182.4) * pinWidth

const markerMargin = 16
const minimumPinScale = 0.4
const dotRadius = 22

function getHerePinScale(
  [x, y]: Point,
  [width, height]: Size,
  rotation: number
) {
  const radians = (rotation * Math.PI) / 180
  const cosine = Math.cos(radians)
  const sine = Math.sin(radians)
  const halfWidth = (pinWidth / 2) * cosine
  const tiltedHeight = pinHeight * sine
  const lowerExtent = (pinWidth / 2) * Math.abs(sine)

  // Measure the rotated SVG bounds from the tip, which stays at the map point.
  return Math.min(
    1,
    (x - markerMargin) / (halfWidth + Math.max(0, -tiltedHeight)),
    (width - x - markerMargin) / (halfWidth + Math.max(0, tiltedHeight)),
    (y - markerMargin) / (pinHeight * cosine + lowerExtent),
    (height - y - markerMargin) / lowerExtent
  )
}

export function HereMarker(
  color: Color,
  [x, y]: Point,
  size: Size,
  rotation: number,
  pinShadow: string
) {
  const scale = getHerePinScale([x, y], size, rotation)

  if (scale < minimumPinScale) {
    return (
      <svg
        width={dotRadius * 2}
        height={dotRadius * 2}
        viewBox="0 0 44 44"
        style={{
          position: 'absolute',
          left: x - dotRadius,
          top: y - dotRadius
        }}
      >
        <circle
          cx={dotRadius}
          cy={dotRadius}
          r={dotRadius}
          fill="black"
          fillOpacity={0.4}
        />
        <circle
          cx={dotRadius}
          cy={dotRadius}
          r={18}
          fill={tinycolor(color).toString()}
          stroke="white"
          strokeWidth={5}
        />
      </svg>
    )
  }

  const width = pinWidth * scale
  const height = pinHeight * scale
  const shadowWidth = 200 * scale
  const shadowHeight = (260 / 825) * shadowWidth

  // Give both layers a shared positioning container in the image renderer.
  return (
    <div
      style={{
        display: 'flex',
        position: 'absolute',
        left: 0,
        top: 0,
        width: '100%',
        height: '100%'
      }}
    >
      <img
        src={pinShadow}
        width={shadowWidth}
        height={shadowHeight}
        style={{
          position: 'absolute',
          left: x,
          top: y - shadowHeight / 2
        }}
      />
      {Pin(color, width, height, {
        position: 'absolute',
        left: x - width / 2,
        top: y - height,
        transformOrigin: 'bottom center',
        transform: `rotate(${rotation}deg)`
      })}
    </div>
  )
}
