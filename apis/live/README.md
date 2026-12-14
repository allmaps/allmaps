# Allmaps Live API

The Editor uses WebSockets for collaborative edits. Georeference imports use
the REST API's admin-only `POST /maps` and `PATCH /maps/:mapId`. After checking
the admin session, REST queues map uploads and forwards individual map
updates to Live. The processing Worker sends queued uploads to Live. Live
checks the service credential before parsing either request.

## Configure HTTP imports

The authenticated `POST /maps` route replaces maps by default (`overwrite=true`).
With `POST /maps?overwrite=false`, Live checks each image for existing maps
under the same database lock as the ShareDB write. It returns the submitted
image URIs whose maps are saved, including identical uploads on retry. The
Worker uses these URIs to schedule parent manifests.

Before deploying, set the same `LIVE_IMPORT_SECRET` on REST, Live and the processing Worker in each
environment. Generate a separate random value per environment, for example
with `openssl rand -hex 32`. Use at least 32 printable ASCII characters without spaces.

- For the REST Worker, use `pnpm --filter @allmaps/api-rest exec wrangler secret put LIVE_IMPORT_SECRET`.
  Add `--env dev` for the development Worker.
- For the processing Worker, run `pnpm --filter @allmaps/processing exec wrangler secret put LIVE_IMPORT_SECRET` with the same environment selection.
- For Live, set the variable on the matching Railway service.
- For the local API runner, set the variable once in `.env.localhost.local`.

REST sends the credential over HTTPS, or HTTP on loopback for local development.
It rejects redirects. Missing configuration disables HTTP imports with a 503.
If the credentials differ, Live returns 401. A synchronous update reports 502;
a queued replacement records the error in its workflow. Health checks and Editor WebSocket connections work independently
of this credential.

## Import IIIF sources after a saved edit

Editor reads the publisher document and existing Allmaps image records while browsing.
When ShareDB acknowledges a saved user edit, Live uses `PUBLIC_REST_BASE_URL` and
`LIVE_IMPORT_SECRET` to request IIIF imports.
Source processing runs independently of the edit acknowledgment.

## Queue image thumbnails

The [thumbnail setting](../../workers/processing/README.md#image-thumbnails)
controls both Live and the processing Worker. The API release sets
`THUMBNAILS_ENABLED` on Railway from the selected environment file.
Live uses `PUBLIC_REST_BASE_URL` and the same `LIVE_IMPORT_SECRET` as REST
in that environment.

After committing a map edit, Live checks whether the image needs
thumbnails and sends its ID to `POST /internal/thumbnails/:imageId` on REST.
REST authenticates the request and returns `202` after its own queue accepts
the job. Live sends the last write's source with both the thumbnail and
analysis requests. Editor edits and PATCH use `processing-interactive`.
Map uploads use `processing-bulk`. Development adds `-dev` to both names.
Live logs a failed request and a later edit or IIIF
import can schedule the image again.

## Image classification

Documents in the ShareDB `images` collection accept three shapes:

- `{}`: classification unknown, with no maps.
- `{ "containsMaps": false }`: the image has been classified as containing no maps.
- A nonempty dictionary of map IDs to maps, using the existing map formats.

The marker cannot coexist with maps, and `containsMaps: true` is not a valid
document. Validation runs before committing a revision. Register the IIIF image
through the REST API before marking it as containing no maps, since the marker
has no image URI. Submit a single JSON1 operation when replacing maps with the
marker or replacing the marker with maps. Map import and update already remove
the marker in the same operation that adds maps. Removing the marker restores
the empty, unknown state.

After a successful ShareDB write, the existing debounced persistence workflow
projects the document into `iiif.images.contains_maps`: `null` for an empty
document, `false` for the marker, and `true` for a map dictionary. Per-image
projection writes run in order. This projection is eventually consistent,
like the map rows; ShareDB remains the versioned source of truth. Classification
revisions do not create map-history rows or change existing map checksums.
Image URI migrations preserve the marker and its SQL projection.

The database migration adds the column and initializes images with current maps
to `true` using the maps table; other images remain `null`. Follow the
[deployment order](../../packages/db/README.md#image-classification-deployment)
to avoid old writers missing the backfill. REST image filtering uses this column
without reading ShareDB snapshots.

This phase only adds backend support. The current Editor does not understand
the marker document yet; its UI, document parsing, and undo/redo support are
deferred. Do not enable classification in an Editor client until it supports
all three document shapes.

## Recompute geographic footprints

Live samples points along resource mask edges where the map transformation bends
them. The local backfill uses the same calculation for the latest active revision
of each map. Set `DATABASE_URL` to the target PostgreSQL database and run from
the repository root:

```sh
pnpm --filter '@allmaps/api-live...' run build
pnpm maps:backfill-geo-masks --dry-run --limit 100
pnpm maps:backfill-geo-masks
```

Dry runs compare the computed and stored coordinates. A write run updates only
changed `geo_mask` values and checks the map revision again before writing.
Each completed batch prints a cursor for `--after <cursor>`. Failed maps keep
their previous geometry and the command exits nonzero. After correcting a
failure, rerun from the start or from the preceding batch cursor.
After the production backfill, rebuild Explore’s footprint and bounds archives
from the updated geometry.
