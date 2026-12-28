import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { dom } from './helpers/browser-dom.ts'
import { browserSvelteLoader } from './helpers/browser-svelte-loader.ts'

const { createRawSnippet, mount, tick, unmount } = await import('svelte')
const { RangeSlider } = await import('../src/lib/range-slider.ts')

after(() => {
  browserSvelteLoader.deregister()
  dom.window.close()
})

function pointer(target: HTMLElement, type: string, x: number) {
  target.dispatchEvent(
    Object.assign(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        buttons: type === 'pointerup' ? 0 : 1
      }),
      { isPrimary: true, pointerId: 1, pointerType: 'mouse' }
    )
  )
}

test('custom tracks use scaled positions and keep native values', async (t) => {
  const changes: boolean[] = []
  const component = mount(RangeSlider, {
    target: document.body,
    props: {
      label: 'Distance',
      thumbLabels: ['Minimum', 'Maximum'],
      min: 0,
      max: 100,
      value: [25, 100],
      draggableRange: true,
      onDragChange: (dragging: boolean) => changes.push(dragging),
      minStepsBetweenThumbs: 1,
      scale: {
        position: (n: number) => Math.sqrt(n / 100),
        valueAt: (x: number) => Math.round(x * x * 100)
      },
      track: createRawSnippet(() => ({ render: () => '<svg></svg>' }))
    }
  })
  t.after(() => unmount(component))
  await tick()
  const track = document.querySelector<HTMLElement>(
    '[data-slot="slider-track"]'
  )!
  assert.ok(track.querySelector('svg'))
  const indicator = track.querySelector<HTMLElement>(
    '[data-slot="slider-indicator"]'
  )!
  assert.equal(indicator.style.width, '50%')
  const values = () =>
    Array.from(track.querySelectorAll('input'), (input) => input.valueAsNumber)
  assert.deepEqual(values(), [25, 100])

  track.getBoundingClientRect = () => new DOMRect(0, 0, 200, 36)
  async function drag(from: number, to: number) {
    pointer(track, 'pointerdown', from)
    pointer(track, 'pointermove', to)
    pointer(track, 'pointerup', to)
    await tick()
  }
  await drag(200, 160)
  assert.deepEqual(values(), [25, 64])
  assert.deepEqual(changes, [true, false])
  assert.equal(indicator.style.width, '30%')
  await drag(130, 110)
  assert.deepEqual(values(), [13, 52])
  assert.deepEqual(changes, [true, false, true, false])
  await drag(110, 0)
  assert.deepEqual(values(), [0, 39])
  await drag(60, 200)
  assert.deepEqual(values(), [61, 100])
})

test('the entire padded control uses the nonlinear scale of the track', async (t) => {
  const component = mount(RangeSlider, {
    target: document.body,
    props: {
      label: 'Distance',
      thumbLabels: ['Minimum', 'Maximum'],
      min: 0,
      max: 100,
      value: [0, 100],
      scale: {
        position: (n: number) => Math.sqrt(n / 100),
        valueAt: (x: number) => Math.round(x * x * 100)
      }
    }
  })
  t.after(() => unmount(component))
  await tick()
  const control = document.querySelector<HTMLElement>(
    '[data-slot="slider-control"]'
  )!
  const track = document.querySelector<HTMLElement>(
    '[data-slot="slider-track"]'
  )!
  control.getBoundingClientRect = () => new DOMRect(0, 0, 220, 36)
  track.getBoundingClientRect = () => new DOMRect(10, 16, 200, 4)
  pointer(control, 'pointerdown', 60)
  pointer(control, 'pointerup', 60)
  await tick()
  assert.equal(track.querySelector('input')?.valueAsNumber, 6)
})

test('linear thumb drags signal their start and end without moving the other thumb', async (t) => {
  const changes: boolean[] = []
  const component = mount(RangeSlider, {
    target: document.body,
    props: {
      label: 'Distance',
      thumbLabels: ['Minimum', 'Maximum'],
      min: 0,
      max: 100,
      value: [20, 80],
      onDragChange: (dragging: boolean) => changes.push(dragging)
    }
  })
  t.after(() => unmount(component))
  await tick()
  const track = document.querySelector<HTMLElement>(
    '[data-slot="slider-track"]'
  )!
  track.getBoundingClientRect = () => new DOMRect(0, 0, 200, 4)
  const thumb = track.querySelector<HTMLElement>('[data-slot="slider-thumb"]')!
  pointer(thumb, 'pointerdown', 40)
  await tick()
  pointer(thumb, 'pointermove', 50)
  await tick()
  pointer(thumb, 'pointermove', 60)
  await tick()
  assert.deepEqual(changes, [true])
  pointer(thumb, 'pointerup', 60)
  await tick()
  assert.deepEqual(changes, [true, false])
  assert.deepEqual(
    Array.from(track.querySelectorAll('input'), (input) => input.valueAsNumber),
    [30, 80]
  )
})
