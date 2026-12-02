# Allmaps Annotations API

See [Hyperdrive setup](../HYPERDRIVE.md) for database connections and local
development, and [cache policies](../CACHE-POLICIES.md) for the endpoint audit.

To browse recent edits, add `cursor=*` to `/maps` or `/organizations/:slug`,
optionally with `modifiedAfter`. Point searches on `/maps` also support cursors
with `intersects=latitude,longitude` and optional `maxArea`. Follow
`rel="next"` in the HTTP `Link` header for the next AnnotationPage.

See the [shared API pagination contract](../rest/README.md#cursor-pagination)
for examples, ordering, page caps, and cursor expiry.

## Inferred map year

Georeference annotations can include an inferred year in `body._allmaps.year`.
The API uses numeric estimates from the current IIIF source and year processor.
A canvas year takes precedence over a manifest year. The field is omitted if
no year is available or if estimates at the preferred level disagree.
