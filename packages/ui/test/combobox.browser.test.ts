import assert from 'node:assert/strict'
import { after, afterEach, test } from 'node:test'
import { dom } from './helpers/browser-dom.ts'
import { browserSvelteLoader } from './helpers/browser-svelte-loader.ts'

const { mount, unmount, tick } = await import('svelte')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { default: CatalogCombobox } =
  await import('./fixtures/CatalogCombobox.svelte')
const agent = createAgent()
let component: ReturnType<typeof mount>
async function settle() {
  await tick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await tick()
}

async function setup(status: 'idle' | 'loading' | 'error' = 'idle') {
  component = mount(CatalogCombobox, {
    target: document.body,
    props: { status }
  })
  await settle()
  const input = document.querySelector<HTMLInputElement>(
    'input[role="combobox"]'
  )!
  input.focus()
  return input
}

async function search(input: HTMLInputElement, text: string) {
  input.value = text
  input.dispatchEvent(new InputEvent('input', { bubbles: true }))
  await settle()
}

afterEach(async () => {
  await unmount(component)
  document.body.replaceChildren()
})
after(() => {
  browserSvelteLoader.deregister()
  dom.window.close()
})

test('the agent can find and change a named combobox by label', async () => {
  const input = await setup()
  assert.equal(input.value, 'West Library')
  const entry = agent.snapshot().find((item) => item.component === 'combobox')
  assert.equal(entry?.label, 'Collection')
  const result = await agent.act({
    steps: [{ ref: 'Collection', action: 'setValue', args: ['North Archive'] }]
  })
  assert.ok(result.ok, result.error?.message)
  await settle()
  assert.equal(input.value, 'North Archive')
  assert.equal(document.querySelector('output')?.textContent?.trim(), 'north')
  assert.equal(
    new dom.window.FormData(document.querySelector('form')!).get('collection'),
    'north'
  )
})

test('filters keywords and skips disabled options on Enter', async () => {
  const input = await setup()
  await search(input, 'maps')
  const options = () => [
    ...document.querySelectorAll('[role="option"]:not([hidden])')
  ]
  assert.deepEqual(
    options().map((item) => item.textContent?.trim()),
    ['North Archive']
  )
  await search(input, 'archive')
  assert.equal(options().length, 2)
  assert.equal(options()[0].getAttribute('aria-disabled'), 'true')
  input.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true
    })
  )
  await settle()
  assert.equal(input.value, 'North Archive')
  assert.equal(document.activeElement, input)
})

test('only pads the empty message when there are no matches', async () => {
  const input = await setup()
  await search(input, 'archive')
  const empty = document.querySelector('[data-slot="combobox-empty"]')
  assert.ok(empty)
  assert.equal(empty.classList.contains('py-2'), false)
  assert.equal(empty.childElementCount, 0)
  await search(input, 'missing')
  assert.ok(empty.firstElementChild?.classList.contains('py-2'))
  await search(input, 'archive')
  assert.equal(empty.childElementCount, 0)
})

test('shows an empty message and restores the current selection on Escape', async () => {
  const input = await setup()
  await search(input, 'missing')
  assert.match(document.body.textContent ?? '', /No collections found/)
  input.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true
    })
  )
  await settle()
  assert.equal(input.value, 'West Library')
  assert.equal(input.getAttribute('aria-expanded'), 'false')
})

for (const status of ['loading', 'error'] as const) {
  test(`shows ${status} instead of the empty message`, async () => {
    const input = await setup(status)
    await search(input, 'missing')
    assert.match(
      document.body.textContent ?? '',
      status === 'loading' ? /Loading/ : /Could not load/
    )
    assert.doesNotMatch(document.body.textContent ?? '', /No collections found/)
  })
}
