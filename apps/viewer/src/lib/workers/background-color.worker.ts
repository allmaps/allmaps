import { expose } from 'comlink'

import { detectProminentColors } from '@allmaps/prominent-colors'

import type { Ring, Size } from '@allmaps/types'

const backgroundColorWorker = {
  computeBackgroundColor(
    resourceSize: Size,
    imageBitmap: ImageBitmap,
    resourceMask?: Ring
  ): [number, number, number] | undefined {
    try {
      const { width, height } = imageBitmap
      const canvas = new OffscreenCanvas(width, height)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Could not create OffscreenCanvas context')
      context.drawImage(imageBitmap, 0, 0)
      const pixels = context.getImageData(0, 0, width, height)
      return detectProminentColors(pixels, resourceSize, resourceMask)[0]?.rgb
    } finally {
      imageBitmap.close()
    }
  }
}

expose(backgroundColorWorker)

export type BackgroundColorWorkerType = typeof backgroundColorWorker
