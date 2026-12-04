# Allmaps Live API

The Editor uses WebSockets for collaborative edits. Georeference imports use
the REST API's admin-only `POST /maps` and `PATCH /maps/:mapId`. After checking
the admin session, REST calls Live with a server-only bearer credential. Live
checks it before parsing the import body.

## Configure HTTP imports

Before deploying, set the same `LIVE_IMPORT_SECRET` on REST and Live in each
environment. Generate a separate random value per environment, for example
with `openssl rand -hex 32`. Use at least 32 printable ASCII characters without spaces.

- For the REST Worker, use `pnpm --filter @allmaps/api-rest exec wrangler secret put LIVE_IMPORT_SECRET`.
  Add `--env dev` for the development Worker.
- For Live, set the variable on the matching Railway service.
- For the local API runner, set the variable once in `.env.localhost.local`.

REST sends the credential over HTTPS, or HTTP on loopback for local development.
It rejects redirects. Missing configuration disables HTTP imports with a 503.
If the two configured credentials differ, Live returns 401 and the REST caller
receives 502. Health checks and Editor WebSocket connections work independently
of this credential.

## Import IIIF sources after a saved edit

Editor reads the publisher document and existing Allmaps image records while browsing.
When ShareDB acknowledges a saved user edit, Live uses `PUBLIC_REST_BASE_URL` and
`LIVE_IMPORT_SECRET` to request IIIF imports.
Source processing runs independently of the edit acknowledgment.

## Queue image thumbnails

Set `THUMBNAILS_ENABLED=true` on the hosted Live service in Railway.
Live uses `PUBLIC_REST_BASE_URL` and the same `LIVE_IMPORT_SECRET` as REST
in that environment. Keep the local Live service disabled by default.

After committing a georeferenced edit, Live checks whether the image needs
thumbnails and sends its ID to `POST /internal/thumbnails/:imageId` on REST.
REST authenticates the request and returns `202` after its own queue accepts
the job. Development uses `iiif-processing-dev` and production uses
`iiif-processing`. Live logs a failed request and a later edit or IIIF
import can schedule the image again.
