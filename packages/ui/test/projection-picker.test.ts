import assert from 'node:assert/strict'
import test from 'node:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

test('the mounted picker follows parent selection changes and resets', async (t) => {
  GlobalRegistrator.register()
  t.after(() => GlobalRegistrator.unregister())
  const { svelteLoader } = await import('./helpers/svelte-loader.ts')
  const { mount, unmount, flushSync } = await import('svelte')
  const { writable, fromStore } = await import('svelte/store')
  const { default: ProjectionPicker } =
    await import('../src/lib/components/ProjectionPicker.svelte')
  svelteLoader.deregister()

  const selected = fromStore(writable<string | undefined>('lambert'))
  const picker = mount(ProjectionPicker, {
    target: document.body,
    props: {
      projections: [
        { id: 'lambert', name: 'Lambert', definition: 'lambert' },
        { id: 'utm', name: 'UTM', definition: 'utm' }
      ],
      get value() {
        return selected.current
      }
    }
  })
  try {
    flushSync()
    const input = document.querySelector('input')!
    assert.equal(input.value, 'Lambert')

    selected.current = 'utm'
    flushSync()
    assert.equal(input.value, 'UTM')

    selected.current = undefined
    flushSync()
    assert.equal(input.value, '')
  } finally {
    await unmount(picker)
  }
})
