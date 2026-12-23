# @allmaps/db

## CLI login deployment

Apply the `20261130205149_cli-login` migration before deploying the updated
APIs. It adds `device_codes` for short-lived login requests and a nullable
`sessions.cli_expires_at` to cap CLI sessions at 30 days. Existing browser
sessions keep their current expiry behavior. Migration generation does not
apply these changes to a database.

Deploy the Console approval page at `/cli/login`, and set
`BETTER_AUTH_DEVICE_VERIFICATION_URL` on the API to its full URL. The shared
`.env.production`, `.env.dev`, and `.env.localhost` files include this setting;
ensure the URL matches the deployed Console. Without it, device authorization
endpoints are disabled. The localhost Console port is defined in `ports.json`.

GitHub credentials remain optional for local PGlite development. An existing
signed-in browser session can approve CLI login without a GitHub provider.
Console's shared login dialog offers the providers advertised by the API and
returns the user to the CLI approval page with their terminal code.

The CLI uses Better Auth's device authorization and bearer plugins. Only the
`allmaps-cli` client is accepted. Approval requires a signed-in, non-anonymous,
unbanned browser session and an explicit approve or deny action. A successful
exchange consumes the request and creates a separate session, so CLI logout
does not sign out the browser. Existing API authorization rules still apply.

Login requests expire after five minutes; expired, abandoned requests are
removed when another login starts. CLI sessions use the existing
seven-day rolling session policy with a server-enforced 30-day maximum since
approval. Session tokens stay in the OS credential store; they are not placed
in browser URLs or printed by the CLI. Auth database queries must not log SQL
values, because those include credentials.

Credential endpoints require browser cookie authentication: `/auth/list-sessions`,
`/auth/admin/list-user-sessions`, `/auth/admin/impersonate-user`,
`/auth/get-access-token`, and `/auth/refresh-token`. Bearer requests are rejected,
and signed cookies from CLI sessions are rejected using an authoritative database
lookup. These restrictions remain active when device login is disabled, so an
existing CLI session cannot obtain another session or a GitHub credential that
outlives its own expiry or logout.

## Admin impersonation

Set `PUBLIC_IMPERSONATION_ORIGIN` to the exact Console origin, including the
port when needed, without a trailing slash. The local and development profiles
set it for both Console and the REST API. Leave it unset in production and
previews. Both impersonation endpoints are disabled when it is absent.

Only admins can start a 15-minute session as a registered non-admin user.
Starting and stopping require the matching browser origin. Temporary sessions
cannot approve CLI logins or start another impersonation.

## Daily domain statistics

The `statistics_daily` table stores one row per URI domain and UTC day. The
daily refresh records counts of active images, current active maps, manifests,
images without a manifest, and images with a geographic footprint. A backfill
counts additions using retained creation timestamps and the first retained map
version with a footprint for each image. Historical snapshot columns stay null
for days without a measurement.

Apply the migration before running the **Daily statistics** workflow. A manual
run can refresh the development database from `develop` or production from
`main`. To backfill activity, choose `backfill` and supply the inclusive UTC
start and end dates. Both modes use the selected environment's `DATABASE_URL`.
Once the workflow is on `main`, setting the repository variable
`STATISTICS_SCHEDULE_ENABLED=true` enables the daily production refresh at
23:43 UTC. Each refresh also recalculates activity since the previous day or
the last snapshot after a missed run. Supply an earlier `--from` date to extend
that range. Later start dates still include all days due for catch-up.

To try the same commands on a migrated local PGlite database, stop its runner
and use its data directory:

```sh
pnpm --filter @allmaps/tools-apis run statistics --mode backfill --db pglite --data-dir /path/to/pglite --from 2026-11-01 --through 2026-11-30
pnpm --filter @allmaps/tools-apis run statistics --mode refresh --db pglite --data-dir /path/to/pglite
```

## Image classification deployment

The migration adds `iiif.images.contains_maps` and backfills `true` for images
with current maps. Other images remain unknown (`null`). It uses the maps table
without querying ShareDB snapshots.

Stop old Live writers before applying the migration, then deploy the updated
APIs. This prevents old writers from adding maps without updating the new column
after the backfill.
