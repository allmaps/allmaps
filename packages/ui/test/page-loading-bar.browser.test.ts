import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { green, pink } from '@allmaps/tailwind'
import { dom } from './helpers/browser-dom.ts'
import { browserSvelteLoader } from './helpers/browser-svelte-loader.ts'

const { mount, unmount, tick } = await import('svelte')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { default: PageLoadingBar } =
  await import('../src/lib/components/PageLoadingBar.svelte')

after(() => {
  browserSvelteLoader.deregister()
  dom.window.close()
})

function cssColor(value: string) {
  const { style } = document.createElement('div')
  style.backgroundColor = value
  return style.backgroundColor
}

test('the page loading bar defaults to pink and has no percentage', async (t) => {
  const component = mount(PageLoadingBar, { target: document.body })
  t.after(() => unmount(component))
  await tick()
  const bar = document.querySelector('[role="progressbar"]')
  assert.ok(bar)
  assert.ok(!bar.hasAttribute('aria-valuenow'))
  assert.equal(getComputedStyle(bar).backgroundColor, cssColor(pink))
  const progress = createAgent()
    .snapshot()
    .find((item) => item.component === 'progress')
  assert.equal(progress?.label, 'Loading page')
})

test('the page loading bar uses the selected Allmaps color', async (t) => {
  const component = mount(PageLoadingBar, {
    target: document.body,
    props: { color: 'green' }
  })
  t.after(() => unmount(component))
  await tick()
  const bar = document.querySelector('[role="progressbar"]')
  assert.ok(bar)
  assert.equal(getComputedStyle(bar).backgroundColor, cssColor(green))
})
