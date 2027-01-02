export function getGeolocationError(code: number) {
  switch (code) {
    case 1:
      return {
        reason: 'denied',
        title: 'Location access is blocked',
        message:
          'Allow location access for this site in your browser settings, then try again.'
      } as const
    case 3:
      return {
        reason: 'timeout',
        title: 'Location request timed out',
        message:
          'Your browser took too long to find your location. Try again near a window or outside.'
      } as const
    default:
      return {
        reason: 'unavailable',
        title: 'Location unavailable',
        message: 'We couldn’t get your location. Wait a moment and try again.'
      } as const
  }
}

// Only used when there are no map thumbnails to display yet.
export function getNearbyMapsStatus(
  hasPosition: boolean,
  error: GeolocationPositionError | undefined,
  maps: { fetchCount: number; loading: boolean }
) {
  if (!hasPosition) {
    return error ? 'error' : 'locating'
  }

  return maps.fetchCount === 0 || maps.loading ? 'searching' : 'empty'
}
