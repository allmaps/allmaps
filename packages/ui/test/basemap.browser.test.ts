import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { get } from 'svelte/store'
import { dom } from './helpers/browser-dom.ts'
import { svelteLoader } from './helpers/svelte-loader.ts'

const { mount, unmount, tick } = await import('svelte')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { playgroundUsage } =
  await import('../src/starlight/components/playground-usage.ts')
const { default: BasemapPlayground } =
  await import('../src/starlight/components/BasemapPlayground.svelte')

after(() => {
  svelteLoader.deregister()
  dom.window.close()
})

test('basemap controls update the example even without WebGL', async (t) => {
  const component = mount(BasemapPlayground, { target: document.body })
  t.after(() => unmount(component))
  const agent = createAgent()
  await tick()
  assert.match(get(playgroundUsage), /style: 'light'/)
  const classic = await agent.act({
    steps: [{ ref: 'Basemap style', action: 'setValue', args: ['classic'] }]
  })
  assert.ok(classic.ok, classic.error?.message)
  await tick()
  assert.match(get(playgroundUsage), /style: 'classic'/)
  assert.match(document.body.textContent, /turquoise water/)

  const survey = await agent.act({
    steps: [
      { ref: 'Basemap style', action: 'setValue', args: ['survey'] },
      { ref: 'Labels', action: 'setChecked', args: [false] },
      { ref: 'Relief', action: 'setChecked', args: [true] }
    ]
  })
  assert.ok(survey.ok, survey.error?.message)
  await tick()
  assert.match(get(playgroundUsage), /style: 'survey', labels: false/)
  assert.match(get(playgroundUsage), /addRelief\(style\)/)
  assert.doesNotMatch(get(playgroundUsage), /overlayLayerId/)
  const overlay = await agent.act({
    steps: [{ ref: 'Basemap style', action: 'setValue', args: ['overlay'] }]
  })
  assert.ok(overlay.ok, overlay.error?.message)
  await tick()
  assert.match(get(playgroundUsage), /style: 'overlay', labels: false/)
  assert.doesNotMatch(
    get(playgroundUsage),
    /overlayLayerId|allmaps\.xyz|new Map/
  )
  assert.match(document.body.textContent, /In Amsterdam, a historical map/)
  assert.equal(document.querySelectorAll('[role="checkbox"]').length, 2)
})
