import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { LngLat, Marker, type Map } from 'maplibre-gl'
import { dom } from './helpers/browser-dom.ts'
import { browserSvelteLoader } from './helpers/browser-svelte-loader.ts'

const { mount, unmount, tick, createRawSnippet } = await import('svelte')
const { createAgent } = await import('@ui-sdk/svelte/agent')
const { Button } = await import('../src/lib/button.ts')
const { Toggle } = await import('../src/lib/toggle.ts')
const { OpacitySlider } = await import('../src/lib/opacity-slider.ts')
const { MapControl } = await import('../src/lib/map-control.ts')
const { LocateUser, LocationState, MapPin, MapPinShadow } =
  await import('../src/lib/location.ts')
const { UserLocation } = await import('../src/lib/maplibre.ts')

after(() => {
  browserSvelteLoader.deregister()
  dom.window.close()
})

test('map pins are decorative and accept SVG sizing and styling', async () => {
  for (const [component, width] of [
    [MapPin, 32],
    [MapPinShadow, 48]
  ] as const) {
    const target = document.createElement('div')
    const pin = mount(component, { target })
    const svg = target.querySelector('svg')!
    assert.equal(svg.getAttribute('aria-hidden'), 'true')
    assert.equal(svg.getAttribute('width'), String(width))
    await unmount(pin)

    const custom = mount(component, {
      target,
      props: { width: 'auto', height: 20, class: 'block' }
    })
    const resized = target.querySelector('svg')!
    assert.equal(resized.getAttribute('width'), 'auto')
    assert.equal(resized.getAttribute('height'), '20')
    assert.ok(resized.classList.contains('block'))
    await unmount(custom)
  }
})

test('map controls share a named container without losing individual buttons', async () => {
  const component = mount(MapControl, {
    target: document.body,
    props: {
      label: 'Zoom',
      children: createRawSnippet(() => ({
        render: () => '<div><button>In</button><button>Out</button></div>'
      }))
    }
  })
  const group = document.querySelector('[role="group"][aria-label="Zoom"]')
  assert.ok(group)
  assert.equal(group.querySelectorAll('button').length, 2)
  assert.ok(group.classList.contains('flex-row'))
  assert.ok(group.classList.contains('rounded-full'))
  assert.ok(group.classList.contains('gap-0.5'))
  await unmount(component)
})

test('a vertical map control can use rounded corners and responsive layout', async () => {
  const component = mount(MapControl, {
    target: document.body,
    props: {
      orientation: 'vertical',
      rounded: 'rounded',
      class: 'sm:flex-row',
      children: createRawSnippet(() => ({
        render: () => '<button>Fit</button>'
      }))
    }
  })
  const container = document.querySelector('button')?.parentElement
  assert.ok(container)
  assert.ok(container.classList.contains('flex-col'))
  assert.ok(container.classList.contains('rounded-md'))
  assert.ok(container.classList.contains('sm:flex-row'))
  assert.equal(container.hasAttribute('role'), false)
  await unmount(component)
})

test('map variants share icon sizing and preserve their individual behavior', async (t) => {
  const target = document.createElement('div')
  document.body.append(target)
  const icon = createRawSnippet(() => ({
    render: () => '<svg aria-hidden="true"></svg>'
  }))
  let clicks = 0
  const action = mount(Button, {
    target,
    props: {
      variant: 'map',
      iconOnly: true,
      'aria-label': 'Fit map',
      icon,
      onclick: () => {
        clicks++
      }
    }
  })
  const toggle = mount(Toggle, {
    target,
    props: {
      variant: 'map',
      'aria-label': 'Inspect maps',
      children: icon
    }
  })
  const opacity = mount(OpacitySlider, {
    target,
    props: { variant: 'map', disabled: true }
  })
  t.after(async () => {
    await Promise.all([unmount(action), unmount(toggle), unmount(opacity)])
    target.remove()
  })
  await tick()
  const buttons = target.querySelectorAll('button')
  assert.equal(buttons.length, 3)
  for (const button of buttons) {
    assert.ok(button.classList.contains('rounded-full'))
    assert.ok(button.classList.contains('h-8'))
    assert.ok(button.classList.contains('min-w-8'))
    assert.ok(button.classList.contains('[&_svg]:size-[22px]'))
    assert.ok(button.classList.contains('pointer-coarse:h-11'))
    assert.ok(button.classList.contains('pointer-coarse:min-w-11'))
    assert.ok(button.classList.contains('pointer-coarse:[&_svg]:size-[26px]'))
    assert.ok(button.querySelector('svg'))
  }
  buttons[0].click()
  buttons[1].click()
  await tick()
  assert.equal(clicks, 1)
  assert.equal(buttons[0].hasAttribute('aria-pressed'), false)
  assert.equal(buttons[1].getAttribute('aria-pressed'), 'true')
  assert.equal(buttons[2].disabled, true)
  assert.equal(buttons[2].getAttribute('aria-expanded'), 'false')
})

function position(longitude: number) {
  return {
    coords: { longitude, latitude: 52.37, accuracy: 10 }
  } as GeolocationPosition
}

async function press(agent: ReturnType<typeof createAgent>, ref: string) {
  const result = await agent.act({ steps: [{ ref, action: 'press' }] })
  assert.ok(result.ok, result.error?.message)
  await tick()
}

test('location works without a map and ignores cancelled requests', async () => {
  const cleared: number[] = []
  let reject!: PositionErrorCallback
  let resolve!: PositionCallback
  let watches = 0
  const location = new LocationState({
    watchPosition(success, error) {
      resolve = success
      assert.ok(error)
      reject = error
      return ++watches
    },
    clearWatch(id) {
      cleared.push(id)
    }
  })
  const agent = createAgent()
  const component = mount(LocateUser, {
    target: document.body,
    props: { location }
  })
  await tick()
  const button = document.querySelector('button')
  assert.ok(button)
  assert.equal(watches, 0)
  await press(agent, 'Find my location')
  assert.equal(button.getAttribute('aria-busy'), 'true')
  await press(agent, 'Cancel location request')
  const stale = resolve
  await press(agent, 'Find my location')
  stale(position(4))
  assert.equal(location.pending, true)
  reject({ code: 1 } as GeolocationPositionError)
  await tick()
  assert.equal(location.mode, 'off')
  assert.match(
    document.querySelector('[role="alert"]')?.textContent ?? '',
    /blocked/
  )
  await press(agent, 'Find my location')
  assert.equal(document.querySelector('[role="alert"]'), null)
  resolve(position(5))
  reject({ code: 2 } as GeolocationPositionError)
  await tick()
  assert.match(
    document.querySelector('[role="alert"]')?.textContent ?? '',
    /last known/
  )
  resolve(position(6))
  await tick()
  assert.equal(document.querySelector('[role="alert"]'), null)
  await press(agent, 'Stop tracking my location')
  assert.equal(location.position, undefined)
  resolve(position(7))
  assert.equal(location.active, false)
  assert.equal(location.position, undefined)
  location.start()
  location.start()
  assert.equal(watches, 4)
  resolve(position(8))
  assert.equal(location.mode, 'following')
  assert.deepEqual(location.position, position(8))
  await unmount(component)
  assert.deepEqual(cleared, [1, 2, 3, 4])
  assert.equal(location.active, false)
})

test('browsing updates the marker, recenters on demand and stops without moving', async (t) => {
  let watches = 0
  const cleared: number[] = []
  let resolve!: PositionCallback
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      watchPosition(success: PositionCallback) {
        resolve = success
        return watches++
      },
      clearWatch(id: number) {
        cleared.push(id)
      }
    }
  })
  t.after(() => {
    Reflect.deleteProperty(navigator, 'geolocation')
  })
  let subscriptions = 0
  let moved!: (event: object) => void
  let center = new LngLat(4, 52)
  const fitBounds = t.mock.fn()
  const easeTo = t.mock.fn()
  const markers: Marker[] = []
  t.mock.method(Marker.prototype, 'addTo', function (this: Marker) {
    markers.push(this)
    document.body.appendChild(this.getElement())
    return this
  })
  const map = {
    fitBounds,
    easeTo,
    getCenter: () => center,
    getBearing: () => 0,
    on(_event: string, handler: typeof moved) {
      moved = handler
      subscriptions++
      return { unsubscribe: () => subscriptions-- }
    }
  } as unknown as Map
  const location = new LocationState()
  const agent = createAgent()
  const control = mount(LocateUser, {
    target: document.body,
    props: { location }
  })
  const layer = mount(UserLocation, {
    target: document.body,
    props: { map, location }
  })
  await tick()
  await press(agent, 'Find my location')
  resolve(position(5))
  await tick()
  assert.ok(document.querySelector('[aria-label="Current location"]'))
  assert.equal(fitBounds.mock.callCount(), 1)
  center = new LngLat(5, 52.37)
  moved({ geolocateSource: true })
  moved({})
  assert.equal(location.mode, 'following')
  resolve(position(5.1))
  await tick()
  assert.equal(easeTo.mock.callCount(), 1)
  assert.equal(easeTo.mock.calls[0].arguments[0].zoom, undefined)
  center = new LngLat(6, 52)
  moved({})
  await tick()
  assert.equal(location.mode, 'browsing')
  assert.equal(subscriptions, 0)
  resolve(position(7))
  await tick()
  assert.equal(markers.length, 1)
  assert.equal(markers[0].getLngLat().lng, 7)
  assert.equal(easeTo.mock.callCount(), 1)
  assert.equal(fitBounds.mock.callCount(), 1)
  await press(agent, 'Recenter on my location')
  assert.equal(watches, 1)
  assert.equal(fitBounds.mock.callCount(), 2)
  assert.equal(fitBounds.mock.calls[1].arguments[0].getCenter().lng, 7)
  center = new LngLat(8, 52)
  moved({})
  await tick()
  await press(agent, 'Stop tracking my location')
  assert.equal(
    document.activeElement?.getAttribute('aria-label'),
    'Find my location'
  )
  assert.equal(markers[0].getElement().isConnected, false)
  assert.deepEqual(cleared, [0])
  assert.equal(fitBounds.mock.callCount(), 2)
  await press(agent, 'Find my location')
  resolve(position(8))
  await tick()
  assert.equal(markers.length, 2)
  assert.equal(markers[1].getElement().isConnected, true)
  await unmount(control)
  await tick()
  assert.equal(markers[1].getElement().isConnected, false)
  assert.deepEqual(cleared, [0, 1])
  assert.equal(subscriptions, 0)
  await unmount(layer)
})
