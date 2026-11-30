# Allmaps Annotations API

See [Hyperdrive setup](../HYPERDRIVE.md) for database connections and local
development, and [cache policies](../CACHE-POLICIES.md) for the endpoint audit.

Bounded map and organization collections support signed cursor pagination using
`limit` and `cursor`. Follow `Link` response headers for next/previous pages;
AnnotationPage and GeoJSON response bodies retain their existing shape.

See the [shared API pagination contract](../rest/README.md#cursor-pagination) for
limits, headers, ordering, cursor expiry, and the required index migration.

Random routes and complete annotations for individual images, canvases, and
manifests are not paginated. Exact totals are not included.
