import assert from 'node:assert/strict'
import { after, afterEach, test } from 'node:test'
import { dom } from './helpers/browser-dom.ts'
import { browserSvelteLoader } from './helpers/browser-svelte-loader.ts'

const { mount, unmount, tick } = await import('svelte')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { Input, createInputController } = await import('../src/lib/input.ts')
let component: ReturnType<typeof mount>

afterEach(async () => {
  await unmount(component)
  document.body.replaceChildren()
})

after(() => {
  browserSvelteLoader.deregister()
  dom.window.close()
})

test('the labeled input supports agent edits, cancellation and native form reset', async () => {
  const form = document.createElement('form')
  document.body.append(form)
  const controller = createInputController()
  component = mount(Input, {
    target: form,
    props: {
      name: 'title',
      'aria-label': 'Map title',
      defaultValue: 'Amsterdam',
      controller,
      onValueChange(value: string, details: { cancel(): void }) {
        if (value === 'blocked') details.cancel()
      }
    }
  })
  await tick()
  const input = form.querySelector('input')!
  assert.equal(input.value, 'Amsterdam')
  controller.focus()
  assert.equal(document.activeElement, input)
  const agent = createAgent()
  const result = await agent.act({
    steps: [{ ref: 'Map title', action: 'setValue', args: ['Delft'] }]
  })
  assert.ok(result.ok, result.error?.message)
  await tick()
  assert.equal(new dom.window.FormData(form).get('title'), 'Delft')
  controller.setValue('blocked')
  await tick()
  assert.equal(input.value, 'Delft')
  form.reset()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await tick()
  assert.equal(input.value, 'Amsterdam')
  assert.equal(controller.getValue(), 'Amsterdam')
})

test('passes native attributes through and excludes disabled inputs from submission', async () => {
  const form = document.createElement('form')
  document.body.append(form)
  component = mount(Input, {
    target: form,
    props: {
      name: 'address',
      type: 'url',
      placeholder: 'Paste a URL',
      'aria-label': 'Address',
      disabled: true,
      value: 'https://example.org'
    }
  })
  await tick()
  const input = form.querySelector('input')!
  assert.equal(input.type, 'url')
  assert.equal(input.placeholder, 'Paste a URL')
  assert.equal(input.disabled, true)
  assert.equal(new dom.window.FormData(form).has('address'), false)
})
