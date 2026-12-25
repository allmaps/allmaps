import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { dom } from './helpers/browser-dom.ts'
import { browserSvelteLoader } from './helpers/browser-svelte-loader.ts'

const { mount, unmount, tick, createRawSnippet } = await import('svelte')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { Button } = await import('../src/lib/button.ts')

after(() => {
  browserSvelteLoader.deregister()
  dom.window.close()
})

test('ghost buttons expose their label and activate with a trailing icon', async () => {
  let presses = 0
  const component = mount(Button, {
    target: document.body,
    props: {
      variant: 'ghost',
      children: createRawSnippet(() => ({ render: () => '<span>Plan</span>' })),
      iconPosition: 'trailing',
      icon: createRawSnippet(() => ({ render: () => '<svg></svg>' })),
      onclick: () => {
        presses++
      }
    }
  })
  await tick()
  const button = document.querySelector('button[data-variant="ghost"]')
  assert.ok(button)
  assert.ok(button.querySelector('[aria-hidden="true"] svg'))
  const result = await createAgent().act({
    steps: [{ ref: 'Plan', action: 'press' }]
  })
  assert.ok(result.ok, result.error?.message)
  assert.equal(presses, 1)
  await unmount(component)
})
