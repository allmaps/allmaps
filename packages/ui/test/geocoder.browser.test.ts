import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { dom } from './helpers/browser-dom.ts'
import { browserSvelteLoader } from './helpers/browser-svelte-loader.ts'
import type { GeocoderGeoJsonFeature } from '../src/lib/geocoder.ts'

const { mount, unmount, tick } = await import('svelte')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { default: Geocoder } =
  await import('../src/lib/components/ui/geocoder/geocoder.svelte')
const { createGeocodeEarthProvider } =
  await import('../src/lib/shared/geocoder/place-search.ts')

after(() => {
  browserSvelteLoader.deregister()
  dom.window.close()
})

test('place search keeps other providers’ matches and selects the full feature', async (t) => {
  const agent = createAgent()
  const place: GeocoderGeoJsonFeature = {
    geometry: { type: 'Point', coordinates: [4.9, 52.37] },
    properties: {
      id: 'test:1',
      provider: { id: 'test', label: 'Test places' },
      data: { id: '1', label: 'Amsterdam' }
    }
  }
  const selected: GeocoderGeoJsonFeature[] = []
  const component = mount(Geocoder, {
    target: document.body,
    props: {
      providers: [
        {
          search: async () => {
            throw new Error('Offline')
          }
        },
        { search: async (query: string) => (query === 'amster' ? [place] : []) }
      ],
      onselect: (feature: GeocoderGeoJsonFeature) => selected.push(feature)
    }
  })
  t.after(() => unmount(component))
  await tick()
  const input = document.querySelector('input')!
  input.focus()
  input.value = 'amster'
  input.dispatchEvent(new InputEvent('input', { bubbles: true }))
  await t.waitFor(() => assert.match(document.body.textContent!, /Amsterdam/))
  assert.equal(
    agent.snapshot().find((item) => item.component === 'combobox')?.label,
    'Search places'
  )
  input.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true
    })
  )
  await tick()
  assert.deepEqual(selected, [place])
  assert.equal(input.getAttribute('aria-expanded'), 'false')
})

test('editing a query cancels the previous search and clearing discards results', async (t) => {
  let signal: AbortSignal | undefined
  const component = mount(Geocoder, {
    target: document.body,
    props: {
      providers: [
        {
          async search(query: string, request: AbortSignal) {
            if (query === 'am') {
              signal = request
              await new Promise<void>((resolve) =>
                request.addEventListener('abort', () => resolve())
              )
            }
            return []
          }
        }
      ],
      onselect: () => assert.fail('Unexpected selection')
    }
  })
  t.after(() => unmount(component))
  await tick()
  const input = document.querySelector('input')!
  input.focus()
  function type(query: string) {
    input.value = query
    input.dispatchEvent(new InputEvent('input', { bubbles: true }))
  }
  type('am')
  await t.waitFor(() => assert.equal(signal?.aborted, false))
  type('ams')
  await t.waitFor(() => assert.equal(signal?.aborted, true))
  await t.waitFor(() =>
    assert.match(document.body.textContent!, /No places found/)
  )
  document
    .querySelector<HTMLButtonElement>('[aria-label="Clear search"]')!
    .click()
  await tick()
  assert.equal(input.value, '')
  assert.equal(document.querySelector('[role="option"]'), null)
})

test('custom provider labels appear alongside place names without coordinates', async (t) => {
  const places: GeocoderGeoJsonFeature[] = ['Netherlands', 'United States'].map(
    (country, index) => ({
      geometry: { type: 'Point', coordinates: [index, 52] },
      properties: {
        id: 'sample:' + index,
        provider: { id: 'sample', label: 'Sample places' },
        data: {
          id: String(index),
          label: 'Amsterdam, ' + country
        }
      }
    })
  )
  const component = mount(Geocoder, {
    target: document.body,
    props: {
      providers: [{ search: async () => places }],
      providerLabels: { sample: 'Demo' },
      onselect: () => assert.fail('Unexpected selection')
    }
  })
  t.after(() => unmount(component))
  await tick()
  const input = document.querySelector('input')!
  input.focus()
  input.value = 'amsterdam'
  input.dispatchEvent(new InputEvent('input', { bubbles: true }))
  await t.waitFor(() =>
    assert.equal(document.querySelectorAll('[role="option"]').length, 2)
  )
  const labels = [...document.querySelectorAll('[role="option"]')].map(
    (option) => option.textContent?.trim().replace(/\s+/g, ' ')
  )
  assert.deepEqual(labels, [
    'Amsterdam, Netherlands Demo',
    'Amsterdam, United States Demo'
  ])
})

test('Geocode Earth encodes queries and expands region abbreviations', async (t) => {
  const requests: URL[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    requests.push(new URL(url))
    return Response.json({
      features: [
        {
          geometry: { type: 'Point', coordinates: [1, 2] },
          properties: {
            id: '1',
            label: 'NY, NY, United States',
            region: 'New York',
            region_a: 'NY'
          }
        }
      ]
    })
  })
  const component = mount(Geocoder, {
    target: document.body,
    props: {
      providers: [createGeocodeEarthProvider('test')],
      onselect: () => assert.fail('Unexpected selection')
    }
  })
  t.after(() => unmount(component))
  await tick()
  const input = document.querySelector<HTMLInputElement>('[role="combobox"]')!
  input.focus()
  input.value = 'A & B #2'
  input.dispatchEvent(new InputEvent('input', { bubbles: true }))
  await t.waitFor(() =>
    assert.equal(
      document.querySelector('[role="option"]')?.textContent?.trim(),
      'NY, New York, United States'
    )
  )
  assert.equal(requests.length, 1)
  assert.equal(requests[0].origin, 'https://api.geocode.earth')
  assert.equal(requests[0].searchParams.get('text'), 'A & B #2')
})

test('failed searches show an error instead of an empty result', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(null, { status: 503 })
  )
  const component = mount(Geocoder, {
    target: document.body,
    props: {
      providers: [createGeocodeEarthProvider('test')],
      onselect: () => assert.fail('Unexpected selection')
    }
  })
  t.after(() => unmount(component))
  await tick()
  const input = document.querySelector('input')!
  input.focus()
  input.value = 'Amsterdam'
  input.dispatchEvent(new InputEvent('input', { bubbles: true }))
  await t.waitFor(() =>
    assert.match(document.body.textContent!, /Could not search places/)
  )
  assert.doesNotMatch(document.body.textContent!, /No places found/)
})
