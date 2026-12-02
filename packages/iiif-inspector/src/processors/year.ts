import { findBestYearInIIIFResource } from '../years.js'
import { defineProcessor } from './registry.js'

export const year = defineProcessor({
  kind: 'year',
  version: 2,
  resourceTypes: ['manifest', 'canvas'],
  derive(resource) {
    const candidate = findBestYearInIIIFResource(resource)
    return candidate
      ? { value: candidate.year, details: candidate }
      : { value: null }
  }
})
