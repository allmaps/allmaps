import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { get } from 'svelte/store'
import { dom } from './helpers/browser-dom.ts'
import { svelteLoader } from './helpers/svelte-loader.ts'

const { mount, unmount, tick } = await import('svelte')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { playgroundUsage } =
  await import('../src/starlight/components/playground-usage.ts')
const { default: Combobox } =
  await import('../src/starlight/components/ComboboxPlayground.svelte')
const { default: Select } =
  await import('../src/starlight/components/SelectPlayground.svelte')

after(() => {
  svelteLoader.deregister()
  dom.window.close()
})

for (const [name, Playground] of Object.entries({ Combobox, Select })) {
  test(name + ' size updates the preview and usage together', async (t) => {
    const component = mount(Playground, { target: document.body })
    t.after(() => unmount(component))
    const agent = createAgent()
    await tick()
    const preview = document.querySelector(
      '[data-ui-preview] [role="combobox"]'
    )!
    for (const size of ['sm', 'default']) {
      const result = await agent.act({
        steps: [{ ref: 'Size', action: 'setValue', args: [size] }]
      })
      assert.ok(result.ok, result.error?.message)
      await tick()
      assert.equal(
        preview.className.includes('control-height-sm'),
        size === 'sm'
      )
      assert.equal(get(playgroundUsage).includes('size="sm"'), size === 'sm')
    }
  })
}
