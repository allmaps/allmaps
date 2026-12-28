import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { dom } from './helpers/browser-dom.ts'
import { browserSvelteLoader } from './helpers/browser-svelte-loader.ts'

const { mount, unmount, tick } = await import('svelte')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { default: ContextToggle } =
  await import('./fixtures/ContextToggle.svelte')

after(() => {
  browserSvelteLoader.deregister()
  dom.window.close()
})

test('the preview toggle and its context menu are separately addressable', async (t) => {
  const agent = createAgent()
  const component = mount(ContextToggle, { target: document.body })
  t.after(async () => {
    await unmount(component)
  })
  await tick()

  const controls = agent
    .snapshot()
    .filter((entry) => !entry.offPage && entry.component !== 'more')
  assert.deepEqual(controls.map((entry) => entry.label).sort(), [
    'Map actions',
    'Show map'
  ])
  const button = document.querySelector('button')
  assert.ok(button)
  assert.equal(button.getAttribute('aria-pressed'), 'false')
  const show = await agent.act({
    steps: [{ ref: 'Show map', action: 'setPressed', args: [true] }]
  })
  assert.ok(show.ok, show.error?.message)
  await tick()
  assert.equal(button.getAttribute('aria-pressed'), 'true')

  const hide = await agent.act({
    steps: [{ ref: 'Map actions', action: 'press', args: ['Hide from map'] }]
  })
  assert.ok(hide.ok, hide.error?.message)
  await tick()
  assert.equal(button.getAttribute('aria-pressed'), 'false')
})

test('keyboard context actions leave the focused toggle unchanged', async (t) => {
  const component = mount(ContextToggle, { target: document.body })
  t.after(async () => {
    await unmount(component)
  })
  await tick()
  const button = document.querySelector('button')!
  button.focus()
  const event = new KeyboardEvent('keydown', {
    key: 'F10',
    shiftKey: true,
    bubbles: true,
    cancelable: true
  })
  button.dispatchEvent(event)
  await tick()
  assert.equal(event.defaultPrevented, true)
  assert.ok(document.querySelector('[role="menu"]'))
  assert.equal(button.getAttribute('aria-pressed'), 'false')
})

test('disabled triggers leave the browser context menu available', async (t) => {
  const component = mount(ContextToggle, {
    target: document.body,
    props: { disabled: true }
  })
  t.after(async () => {
    await unmount(component)
  })
  await tick()
  const button = document.querySelector('button')!
  const event = new KeyboardEvent('keydown', {
    key: 'F10',
    shiftKey: true,
    bubbles: true,
    cancelable: true
  })
  button.dispatchEvent(event)
  await tick()
  assert.equal(event.defaultPrevented, false)
  assert.equal(document.querySelector('[role="menu"]'), null)
})
