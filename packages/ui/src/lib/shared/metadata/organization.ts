import type { GeoreferencedMap } from '@allmaps/annotation'
import type { Organization, OrganizationSummary } from './types.js'

const DOMINANT_ORGANIZATION_THRESHOLD = 0.6

function getOrganization(map: GeoreferencedMap): Organization | undefined {
  const provider = map.resource.provider?.[0]
  if (provider?.label) {
    return { label: provider.label, url: provider.homepage?.[0]?.id }
  }
}

/** Summarize the selected map's provider or the dominant provider across maps. */
export function getOrganizationSummary(
  maps: GeoreferencedMap[],
  selectedMapId?: string
): OrganizationSummary | undefined {
  if (selectedMapId) {
    const selectedMap = maps.find((map) => map.id === selectedMapId)
    if (selectedMap) {
      const organization = getOrganization(selectedMap)
      return organization
        ? { organization, otherOrganizationCount: 0 }
        : undefined
    }
  }

  const counts = new Map<
    string,
    { organization: Organization; count: number }
  >()
  for (const map of maps) {
    const organization = getOrganization(map)
    if (!organization) continue

    const key = JSON.stringify(organization.label)
    const entry = counts.get(key)
    if (entry) {
      entry.count++
    } else {
      counts.set(key, { organization, count: 1 })
    }
  }

  // A single provider must cover every map. With several providers, missing
  // labels still count towards the total number of maps.
  const threshold = counts.size === 1 ? 1 : DOMINANT_ORGANIZATION_THRESHOLD
  for (const { organization, count } of counts.values()) {
    if (count / maps.length >= threshold) {
      return { organization, otherOrganizationCount: counts.size - 1 }
    }
  }
}
