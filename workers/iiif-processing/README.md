# IIIF processing

The REST API sends each task to Cloudflare Queues. The consumer uses the queue message ID as the Workflow instance ID. Redelivery therefore reaches the same instance. Cloudflare records Workflow progress and errors.

## Local development

Run these commands from the repository root in separate terminals. The API runner
opens the usual local PGlite directory, seeds an empty database and shares it
on `127.0.0.1:5432`. If an existing database needs migrations, stop the runner
and run `pnpm db:migrate --db=pglite` first.

```sh
# First terminal
pnpm dev:apis --pglite-socket

# Second terminal
pnpm --filter @allmaps/iiif-processing dev
```

Wrangler runs the dev Workflow and queue locally with thumbnails disabled.
With `--pglite-socket`, REST and Live send tasks to the processing Worker on
loopback port 8787. Open a IIIF manifest or image in Editor to submit an import.
REST returns `202` once the local queue accepts it, `204` for a current resource
or `503` when the Worker is unavailable. The Node runner can start before Wrangler.
No Cloudflare credentials are required.

To queue missing metadata for resources already in PGlite, trigger reconciliation
from a third terminal:

```sh
pnpm --filter @allmaps/iiif-processing exec wrangler workflows trigger iiif-processing-dev '{"type":"reconcile"}' --env dev --local
```

For **Neon dev**, set `NEON_DEV_DATABASE_URL` in your shell to the migrated
development branch's connection string, including its TLS settings. Launch
Wrangler with the override scoped to that process. Workflow writes then go
to Neon dev. The local PGlite runner is optional for this mode.

```sh
CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE="${NEON_DEV_DATABASE_URL:?Set the Neon dev connection URL}" \
  pnpm --filter @allmaps/iiif-processing dev
```

## Imports

Public `PUT /images/:id` and `PUT /manifests/:id` require `{url, checksum}`. A current source with up-to-date outputs returns an empty `204`. Admins and collaborators can submit a single resource or a batch. Organization owners with an eligible plan can submit resources within their configured domains. The worker applies these domain restrictions to redirects and IIIF resource IDs. All import routes return an empty `202` after the queue accepts the work. If a send fails, the API returns `503` and clients can retry. Workers check the stored source and outputs on retries.

Use the 16-character checksum from `@allmaps/id` on the parsed source JSON. Workers verify the checksum and expected canonical identifier when fetching public imports. Matching sources become eligible for upstream verification after 30 days. Editor resolves aliases through its synchronous resolution endpoints and submits imports independently.

## Derived outputs

Add a processor file in `packages/iiif-inspector/src/processors` and register it in that directory's `index.ts`. Declare its resource types, kind and version. Bumping the version makes existing results eligible for backfill. The year processor inspects manifests and their individual canvases. PostgreSQL stores the JSONB value, optional evidence, source checksum and processor version in `iiif.derived_metadata`. A row with a null value records a completed inspection with no inferred value.

Production publishes WebP thumbnails for georeferenced images at `thumbnails/{imageId}/{256,512,1024}.webp`. The number is the maximum long edge. The worker sets `iiif.images.thumbnail_updated_at` after all three writes succeed. Development has no Images or thumbnail R2 binding. Its Workflow skips previously queued thumbnail tasks and continues to process metadata.

## Backfills

Set `DATABASE_URL` for the target database. The script scans for missing or stale outputs and reports how many tasks Cloudflare accepted. An interrupted run can be restarted. With both `--force` and `--limit`, each invocation starts at the beginning and selects the same first records while the eligible set stays the same. To force a full backfill, omit the limit. Pending tasks can be submitted again, and processors check freshness before writing. With `--force`, every selected output is processed again. Thumbnail backfills require `THUMBNAILS_ENABLED=true` in production.

```sh
pnpm iiif:backfill metadata --kind year --dry-run
pnpm iiif:backfill metadata --kind year --limit 100
pnpm iiif:backfill thumbnails --dry-run
pnpm iiif:backfill all
```

Live publishes after committing a georeference. Configure Live and the backfill command with the target account's `CLOUDFLARE_ACCOUNT_ID`, `IIIF_QUEUE_ID` and `IIIF_QUEUE_TOKEN` (Queues Write). Dry runs only need database access. The daily 03:00 UTC Workflow scans the same eligible records to recover missing outputs, including after a Live process stops between committing and publishing.

## Deployment

Provision the primary queue and dead-letter queue for each environment and the production R2 bucket named in `wrangler.jsonc`. Configure the production Live API with `THUMBNAILS_ENABLED=true`. The API release job verifies Hyperdrive, migrates PostgreSQL and deploys the processing Worker before REST. Before the first release to each environment, deploy the processing Worker once so the preflight can read its settings. After provisioning the queues and verifying the configured Hyperdrive, run `pnpm --filter @allmaps/iiif-processing run deploy:dev` for development. For production, also provision the thumbnail bucket and enable Cloudflare Images, then run `pnpm --filter @allmaps/iiif-processing run deploy` with production credentials. Inspect dead-letter messages and Workflow step history when a publisher is unavailable. A new submission or backfill can retry a failed job.
