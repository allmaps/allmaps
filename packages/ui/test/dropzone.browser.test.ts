import assert from 'node:assert/strict'
import { after, afterEach, test } from 'node:test'
import { dom } from './helpers/browser-dom.ts'
import { browserSvelteLoader } from './helpers/browser-svelte-loader.ts'

Object.defineProperty(window, 'matchMedia', {
  value: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {}
  })
})
const { mount, unmount, tick } = await import('svelte')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { Dropzone } = await import('../src/lib/dropzone.ts')
let component: ReturnType<typeof mount>

afterEach(async () => {
  await unmount(component)
  document.body.replaceChildren()
})
after(() => {
  browserSvelteLoader.deregister()
  dom.window.close()
})

test('accepts a pasted address only after review is requested', async () => {
  const submitted: string[] = []
  component = mount(Dropzone, {
    target: document.body,
    props: {
      onFile: () => assert.fail('Unexpected file'),
      onUrl: (url: string) => submitted.push(url)
    }
  })
  await tick()
  const agent = createAgent()
  assert.ok(agent.snapshot().some((control) => control.label === 'IIIF URL'))
  const input = document.querySelector<HTMLInputElement>(
    'input[aria-label="IIIF URL"]'
  )!
  for (const address of [
    'file:///private',
    'https://maps.example/collection'
  ]) {
    input.value = address
    input.dispatchEvent(new InputEvent('input', { bubbles: true }))
    await tick()
    assert.deepEqual(submitted, [])
    document.querySelector('form')!.requestSubmit()
    await tick()
  }
  assert.deepEqual(submitted, ['https://maps.example/collection'])
})

test('applies accept, size and validation rules before calling onFile', async () => {
  const selected: string[] = []
  component = mount(Dropzone, {
    target: document.body,
    props: {
      accept: ['.json'],
      maxSize: 5,
      maxSizeLabel: '5 B',
      validate: (file: File) =>
        file.name === 'blocked.json' ? 'Blocked' : null,
      onFile: (file: File) => selected.push(file.name)
    }
  })
  await tick()
  assert.equal(document.querySelector('form'), null)
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!
  for (const name of ['bad.csv', 'large.json', 'blocked.json', 'ok.json']) {
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new File([name === 'large.json' ? '123456' : '{}'], name)]
    })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await tick()
    if (name === 'large.json') {
      assert.equal(
        document.querySelector('[role=alert]')?.textContent?.trim(),
        'Choose a file up to 5 B.'
      )
    }
  }
  assert.deepEqual(selected, ['ok.json'])
  assert.equal(document.querySelector('[role=alert]'), null)
})

test('renders distinct footprints immediately without a network request', async (context) => {
  const request = context.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected request')
  })
  component = mount(Dropzone, {
    target: document.body,
    props: { onFile: () => assert.fail('Unexpected file') }
  })
  await tick()
  const outlines = [...document.querySelectorAll('svg svg path')].map((path) =>
    path.getAttribute('d')
  )
  assert.equal(outlines.length, 12)
  assert.equal(new Set(outlines).size, 12)
  assert.equal(request.mock.callCount(), 0)
})

test('the shared file button opens the picker once and retains its description', async (context) => {
  component = mount(Dropzone, {
    target: document.body,
    props: { hint: 'JSON files', onFile: () => assert.fail('Unexpected file') }
  })
  await tick()
  const button = document.querySelector('button')!
  assert.equal(button.textContent?.trim(), 'Choose file')
  assert.equal(button.dataset.variant, 'primary')
  assert.equal(
    document
      .getElementById(button.getAttribute('aria-describedby')!)
      ?.textContent?.trim(),
    'JSON files'
  )
  const file = document.querySelector<HTMLInputElement>('input[type=file]')!
  const pick = context.mock.method(file, 'click', () => {})
  button.click()
  assert.equal(pick.mock.callCount(), 1)
})
