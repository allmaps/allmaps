type LocationProvider = Pick<Geolocation, 'watchPosition' | 'clearWatch'>

export class LocationState {
  #mode = $state<'off' | 'following' | 'browsing'>('off')
  #position = $state.raw<GeolocationPosition>()
  #error = $state('')
  #cancel?: () => void

  readonly #geolocation?: LocationProvider

  constructor(geolocation?: LocationProvider) {
    this.#geolocation = geolocation
  }

  get mode() {
    return this.#mode
  }

  get active() {
    return this.#mode !== 'off'
  }

  get pending() {
    return this.active && !this.#position
  }

  get position() {
    return this.#position
  }

  get error() {
    return this.#error
  }

  start() {
    if (this.active) return
    const gps = this.#geolocation ?? globalThis.navigator?.geolocation
    if (!gps) {
      this.#error = 'Location is unavailable in this browser.'
      return
    }

    this.#mode = 'following'
    this.#error = ''
    let cancelled = false

    const success = (position: GeolocationPosition) => {
      if (cancelled) return
      this.#position = position
      this.#error = ''
    }
    const failure = (reason: GeolocationPositionError) => {
      if (cancelled) return
      if (reason.code !== 1 && this.#position) {
        this.#error = 'Signal lost. Showing your last known location.'
        return
      }

      this.stop()
      this.#error =
        reason.code === 1
          ? 'Location access is blocked. Allow it in your browser settings.'
          : 'Couldn’t find your location. Try again.'
    }

    const options = { enableHighAccuracy: true, timeout: 15000 }
    const watchId = gps.watchPosition(success, failure, options)
    this.#cancel = () => {
      cancelled = true
      gps.clearWatch(watchId)
    }
  }

  stop() {
    this.#cancel?.()
    this.#cancel = undefined
    this.#mode = 'off'
    this.#position = undefined
    this.#error = ''
  }

  browse() {
    if (this.active) this.#mode = 'browsing'
  }

  follow() {
    if (this.active) this.#mode = 'following'
  }

  toggle() {
    if (this.active) this.stop()
    else this.start()
  }
}
