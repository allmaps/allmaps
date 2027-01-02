import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  getGeolocationError,
  getNearbyMapsStatus
} from '../src/lib/shared/geolocation.ts'

const unavailable: GeolocationPositionError = {
  code: 2,
  message: '',
  PERMISSION_DENIED: 1,
  POSITION_UNAVAILABLE: 2,
  TIMEOUT: 3
}

test('only permission errors suggest changing browser settings', () => {
  const denied = getGeolocationError(unavailable.PERMISSION_DENIED)
  assert.equal(denied.reason, 'denied')
  assert.match(denied.message, /settings/)

  assert.equal(getGeolocationError(unavailable.code).reason, 'unavailable')
  assert.equal(getGeolocationError(unavailable.TIMEOUT).reason, 'timeout')
  for (const code of [unavailable.code, unavailable.TIMEOUT, 99]) {
    assert.doesNotMatch(getGeolocationError(code).message, /settings/)
  }
})

test('location errors are shown immediately and clearing them resumes locating', () => {
  const maps = { fetchCount: 0, loading: false }
  assert.equal(getNearbyMapsStatus(false, unavailable, maps), 'error')
  assert.equal(getNearbyMapsStatus(false, undefined, maps), 'locating')
})

test('an empty result requires a position and a finished map search', () => {
  const maps = { fetchCount: 0, loading: false }
  assert.equal(getNearbyMapsStatus(true, undefined, maps), 'searching')
  maps.loading = true
  assert.equal(getNearbyMapsStatus(true, undefined, maps), 'searching')
  maps.fetchCount = 1
  maps.loading = false
  assert.equal(getNearbyMapsStatus(true, undefined, maps), 'empty')
  maps.loading = true
  assert.equal(getNearbyMapsStatus(true, undefined, maps), 'searching')
})

test('a valid position still allows a search after a watch error', () => {
  const maps = { fetchCount: 0, loading: true }
  assert.equal(getNearbyMapsStatus(true, unavailable, maps), 'searching')
})
