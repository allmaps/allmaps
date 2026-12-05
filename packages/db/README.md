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

1. Apply the migration that adds `iiif.images.contains_maps` and let it commit.
   The schema migration does not backfill rows, so its exclusive table lock is
   released before the backfill starts.
2. Deploy the updated APIs and wait until all old Live writers have exited.
   Old writers do not populate the new column when adding maps.
3. Run the backfill in a separate transaction, using the target database URL:

   ```sh
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f packages/db/scripts/backfill-image-contains-maps.sql
   ```

The backfill uses current map rows, without querying ShareDB snapshots. It sets
only unknown (`null`) classifications with current maps to `true`, preserving
explicit `false` classifications and values already projected by new writers.
It is safe to rerun, including to catch maps created by old writers during rollout.
