# IIIF import Worker

Each queue message starts a Cloudflare Workflow that fetches an image information document or manifest and writes it through Hyperdrive. After an Editor edit commits, Live supplies an expected canonical Allmaps ID and a parsed-resource checksum as a change hint. The worker checks for an existing match under the publisher lock, otherwise it fetches the publisher’s current document and verifies its identity. An explicit import without an expected ID can pin the submitted document with its raw checksum. For an organization-scoped import, supply `domains` to restrict the fetched URL, redirects and parsed IIIF identifiers.

The queue uses the message ID as the Workflow instance ID so redeliveries can acknowledge an existing instance. The dead-letter queue receives messages that exhaust their retries while starting a Workflow. Once the instance starts, its step retries and final import result are visible in Cloudflare Workflows.

Saving maps through REST also schedules their parent manifests. REST follows
nested `resource.partOf` references and looks up previously indexed canvas
and image links. Multiple sheets from one manifest share the same import.
Map uploads and unscoped manifest imports reuse a verified source for 24 hours.
If year inference is out of date, the worker can inspect the saved JSON.
The worker checks freshness under the publisher lock so overlapping submissions
using the declared manifest URI can reuse the first fetch.
Organization-scoped imports verify the publisher and redirects against their
current domain permissions.

The Worker uses a dedicated Hyperdrive pool in each environment. Each pool has
a soft limit of five origin connections and SQL caching disabled. Queued imports
and metadata jobs use this pool. Each backfill scanner uses one direct connection.

## Derived metadata

After verifying an import, the workflow runs each registered processor for the
resource type. The year processor inspects the manifest and each canvas
independently. Each inferred year is stored as a JSON number in
`iiif.derived_metadata`, with its evidence in `details`. An undated canvas
has no row. A canvas with a year has its own row even when the manifest
has the same year, since publishers can describe a shared canvas differently.

The final page saves the manifest result (including a null year) and the
completed canvas processor version. An unchanged manifest can then skip all
its canvases. Older manifest rows have no completion marker and are scanned
once on their next import. When a pending atlas spans multiple pages,
concurrent workflows join one scan for the same source revision and processor
versions. The import waits for that scan to finish.

To add a processor, add a file beside
[`year.ts`](../../packages/iiif-inspector/src/processors/year.ts), declare its
`kind`, `version`, and `resourceTypes`, and register it in
[`processors/index.ts`](../../packages/iiif-inspector/src/processors/index.ts).
Increment its version when its inference rules change. On the next queued
import the worker skips results with a current source checksum and processor
version, including null results.

## Image thumbnails

Thumbnail generation requires a current georeferenced map and a saved IIIF
image information document. If an edit arrives first, a later image import can
queue the thumbnails after saving the document. Both imports and Live edits
use this eligibility check. Each thumbnail message contains one canonical image ID.

The workflow fetches one IIIF representation, using a bounded tile grid when
the source only supports tiles. Cloudflare Images encodes three WebPs with
maximum long edges of 256, 512 and 1024 pixels. Each keeps the aspect ratio
and available resolution of the source. Append `/{imageId}/{size}.webp` to
the hostname for the environment.

| Environment | Public hostname              | R2 bucket                | Queue                 |
| ----------- | ---------------------------- | ------------------------ | --------------------- |
| Development | `dev.thumbnails.allmaps.org` | `allmaps-thumbnails-dev` | `iiif-processing-dev` |
| Production  | `thumbnails.allmaps.org`     | `allmaps-thumbnails`     | `iiif-processing`     |

Concurrent thumbnail jobs for one image share a database lock so only one fetches and encodes the image.
The workflow sets `iiif.images.thumbnail_updated_at` after all three writes
succeed. Retrying an interrupted upload overwrites the same keys. Importing
changed image metadata clears the timestamp and makes the image eligible again.

Each hosted Worker uses the `IMAGES` binding, the `THUMBNAILS` R2 binding and
its own `IIIF_QUEUE` producer. Apply the database migration before deploying
and enable the [Live API queue producer](../../apis/live/README.md#queue-image-thumbnails).

To test on development, import or edit a single georeferenced image. Only
images linked to that event become eligible for processing. The local
Wrangler dev command disables thumbnails.

## Backfill existing resources

Deploy the updated processing worker before submitting year jobs. From the
repository root, run `pnpm build:apis` once. Set `DATABASE_URL`
for the target database. To submit jobs, also set `CLOUDFLARE_ACCOUNT_ID`,
`IIIF_QUEUE_ID` and `IIIF_QUEUE_TOKEN` for that environment’s processing
queue. The command reads `.env.<environment>`, then `.env.<environment>.local`;
exported shell variables take precedence.

```sh
pnpm iiif:backfill years --env dev --dry-run
pnpm iiif:backfill years --env dev --limit 10
pnpm iiif:backfill thumbnails --env production --dry-run
pnpm iiif:backfill thumbnails --env production --limit 10
```

A dry run counts eligible manifests or images and shows how many the limit
would select. Each year message covers one saved manifest and its canvases.
The backfill skips a manifest when its year row matches the saved source
checksum and both the manifest and canvas processor versions are current.
This includes completed scans that found no years. A thumbnail message covers all three sizes
for one eligible image. Bulk thumbnail submission is production-only.

Thumbnail backfills read 100 images at a time and queue one image per IIIF
hostname in each round. After the queue accepts a round, the command waits
at least two seconds before submitting the next, including across pages.
Cloudflare processes images asynchronously, so downloads can still overlap.

Omit `--limit` to queue all eligible resources. The command returns after the
queue accepts the batches. Let the workflows finish before rerunning a
limited backfill, since in-flight resources can still appear in the selection.

### Run a production backfill from GitHub

In **Actions**, select **Backfill IIIF years** or **Backfill IIIF thumbnails**,
then **Run workflow** on `main`. Leave **Dry run** checked to preview the
eligible count. To queue a trial, uncheck it and enter a **Limit** such as
`10`. A blank limit selects all eligible manifests (years) or images
(thumbnails). The run finishes once Cloudflare accepts the jobs.

The GitHub job has a 60-minute timeout. For large thumbnail backfills
dominated by one host, use limited runs that fit within the hour.

Configure the GitHub `production` environment with the `DATABASE_URL` secret
for previews. Queueing also uses the `CLOUDFLARE_ACCOUNT_ID` and
`IIIF_QUEUE_ID` variables for the production `iiif-processing` queue. For live runs,
the workflow uses the `IIIF_QUEUE_TOKEN` secret when configured and falls
back to the production deployment secret, `CLOUDFLARE_API_TOKEN`.

## Local development

From the repository root, start the API runner with a shared PGlite database:

```sh
pnpm dev:apis --pglite-socket
```

In a second terminal, start the local queue consumer:

```sh
pnpm --filter @allmaps/iiif-processing dev
```

Send a batch to the local Worker, replacing the example URL with a reachable image service's info.json:

```sh
curl -i http://127.0.0.1:8787/__dev/iiif-queue \
  -H 'Content-Type: application/json' \
  -d '[{"body":{"type":"import","resourceType":"image","url":"https://example.org/iiif/map/info.json"}}]'
```

A 204 response confirms the local queue accepted the batch. The API runner reads the resulting images and manifests from the same PGlite database.

## First deployment

Provision both queues for the target environment before the first deployment.

| Environment | Import queue        | Dead-letter queue        | Worker                  |
| ----------- | ------------------- | ------------------------ | ----------------------- |
| Development | iiif-processing-dev | iiif-processing-dev-dead | iiif-processing-develop |
| Production  | iiif-processing     | iiif-processing-dead     | iiif-processing         |

The API release preflight verifies that every Worker already has its environment's Hyperdrive binding. After provisioning the queues, bootstrap the Worker once with `pnpm --filter @allmaps/iiif-processing run deploy:dev` for development or `pnpm --filter @allmaps/iiif-processing run deploy --env ''` for production. Run the same command with Queue and Workflow management permissions when changing the consumer or Workflow configuration.

Routine API releases upload a Worker version and deploy it to 100% using the existing Queue consumer and Workflow. The version tag identifies the GitHub Actions run and attempt.
