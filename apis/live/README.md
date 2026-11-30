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
