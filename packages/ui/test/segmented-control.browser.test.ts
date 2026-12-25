import assert from 'node:assert/strict'
import { after, afterEach, test } from 'node:test'
import { dom } from './helpers/browser-dom.ts'
import { browserSvelteLoader } from './helpers/browser-svelte-loader.ts'

const { createRawSnippet, mount, unmount, tick } = await import('svelte')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { SegmentedControl } = await import('../src/lib/segmented-control.ts')
let component: ReturnType<typeof mount>

async function setup(disabled = false) {
  const form = document.createElement('form')
  document.body.append(form)
  const changes: string[] = []
  component = mount(SegmentedControl, {
    target: form,
    props: {
      'aria-label': 'Size tiles by',
      name: 'metric',
      value: 'images',
      items: [
        { value: 'images', label: 'Images', color: 'purple' },
        { value: 'maps', label: 'Maps', color: 'blue' },
        { value: 'manifests', label: 'Manifests', disabled: true }
      ],
      disabled,
      onValueChange: (value: string) => changes.push(value)
    }
  })
  await tick()
  const items = form.querySelectorAll<HTMLButtonElement>('[role="radio"]')
  const submitted = () => new dom.window.FormData(form).get('metric')
  return { items, changes, submitted }
}

afterEach(async () => {
  await unmount(component)
  document.body.replaceChildren()
})

after(() => {
  browserSvelteLoader.deregister()
  dom.window.close()
})

test('the named control updates its selected item and form value together', async () => {
  const { items, changes, submitted } = await setup()
  assert.equal(submitted(), 'images')
  const result = await createAgent().act({
    steps: [{ ref: 'Size tiles by', action: 'setValue', args: ['maps'] }]
  })
  assert.ok(result.ok, result.error?.message)
  await tick()
  assert.equal(items[0].getAttribute('aria-checked'), 'false')
  assert.equal(items[1].getAttribute('aria-checked'), 'true')
  assert.equal(submitted(), 'maps')
  assert.deepEqual(changes, ['maps'])
})

test('the indicator moves in both directions without losing its size', async () => {
  const { items } = await setup()
  const group = document.querySelector<HTMLElement>('[role="radiogroup"]')
  assert.ok(group)
  const accent = () => group.style.getPropertyValue('--segment-color')
  const selector = '[data-slot="segmented-control-indicator"]'
  const indicator = group.querySelector<HTMLElement>(selector)
  assert.ok(indicator)
  assert.equal(accent(), 'var(--allmaps-color-purple)')
  for (const [index, item] of items.entries()) {
    const left = index * 72
    Object.defineProperty(item, 'offsetWidth', { value: 72 })
    Object.defineProperty(item, 'offsetLeft', { value: left })
    item.getBoundingClientRect = () => new DOMRect(left, 0, 72, 32)
  }
  for (const [index, direction, color] of [
    [1, 'right', 'blue'],
    [0, 'left', 'purple']
  ] as const) {
    items[index].click()
    await tick()
    assert.equal(items[index].getAttribute('aria-checked'), 'true')
    assert.equal(group.querySelector(selector), indicator)
    assert.equal(indicator.dataset.activationDirection, direction)
    assert.equal(accent(), `var(--allmaps-color-${color})`)
    assert.equal(
      indicator.style.getPropertyValue('--segmented-control-indicator-left'),
      `${index * 72}px`
    )
    assert.equal(
      indicator.style.getPropertyValue('--segmented-control-indicator-width'),
      '72px'
    )
  }
})

test('arrows skip disabled items and move the single tab stop', async () => {
  const { items, changes, submitted } = await setup()
  items[0].focus()
  items[0].dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })
  )
  await tick()
  assert.equal(document.activeElement, items[1])
  assert.equal(items[0].tabIndex, -1)
  assert.equal(items[1].tabIndex, 0)
  assert.equal(submitted(), 'maps')
  items[2].click()
  await tick()
  assert.deepEqual(changes, ['maps'])
})

test('a disabled control keeps its selection and is omitted from forms', async () => {
  const { items, changes, submitted } = await setup(true)
  items[1].click()
  await tick()
  assert.equal(items[0].getAttribute('aria-checked'), 'true')
  assert.equal(submitted(), null)
  assert.deepEqual(changes, [])
})

test('renders plain text labels by default', async () => {
  const { items } = await setup()
  assert.deepEqual(
    Array.from(items, (item) => item.textContent?.trim()),
    ['Images', 'Maps', 'Manifests']
  )
})

test('custom content receives each item and keeps the segment selectable', async () => {
  const children = createRawSnippet<[{ value: string; label: string }]>(
    (item) => ({
      render: () =>
        `<strong data-value="${item().value}">${item().label}</strong>`
    })
  )
  component = mount(SegmentedControl, {
    target: document.body,
    props: {
      'aria-label': 'View',
      value: 'map',
      items: [
        { value: 'map', label: 'Map' },
        { value: 'image', label: 'Image' }
      ],
      children
    }
  })
  await tick()
  const items = document.querySelectorAll<HTMLButtonElement>('[role="radio"]')
  const group = document.querySelector<HTMLElement>('[role="radiogroup"]')
  assert.equal(
    group?.style.getPropertyValue('--segment-color'),
    'var(--allmaps-color-pink)'
  )
  assert.equal(
    items[0].querySelector('strong[data-value="map"]')?.textContent,
    'Map'
  )
  const image = items[1].querySelector<HTMLElement>(
    'strong[data-value="image"]'
  )
  assert.ok(image)
  assert.equal(image.textContent, 'Image')
  image.click()
  await tick()
  assert.equal(items[1].getAttribute('aria-checked'), 'true')
  assert.equal(items[0].getAttribute('aria-checked'), 'false')
})
