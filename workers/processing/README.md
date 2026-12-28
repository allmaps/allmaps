# Processing Worker

The Worker runs two Cloudflare Workflows with independent concurrency limits.
Both use the same processing code and Hyperdrive pool.

| Environment | Interactive queue and Workflow | Limit | Bulk queue and Workflow | Limit |
| --- | --- | --- | --- | --- |
| Development | `processing-interactive-dev` | 2 | `processing-bulk-dev` | 2 |
| Production | `processing-interactive` | 2 | `processing-bulk` | 5 |

- **Interactive** handles Editor saves, Editor requests for IIIF resources and
  `PATCH /maps/:id`.
- **Bulk** handles every `POST /maps` (including a single map and
  `overwrite=false`), public image, manifest and organization imports, and
  queued backfill work. The thumbnail backfill still renders on the GitHub
  runner and queues its color jobs here.

Parent manifests, scans, thumbnails and colors stay on the originating path.
Live keeps the source of the last write with each pending image snapshot.
After saving, it passes that source to the authenticated REST endpoints for
analysis and thumbnails. Only internal requests can select the path.

An import fetches an image information document or manifest and writes it through Hyperdrive. After an Editor edit commits, Live supplies an expected canonical Allmaps ID and a parsed-resource checksum as a change hint. The worker checks for an existing match under the publisher lock, otherwise it fetches the publisher’s current document and verifies its identity. An explicit import without an expected ID can pin the submitted document with its raw checksum. For an organization-scoped import, supply `domains` to restrict the fetched URL, redirects and parsed IIIF identifiers.

Except for analysis backfills, the queue uses the message ID as the Workflow instance ID so redeliveries can acknowledge an existing instance. The dead-letter queue receives messages that exhaust their retries while starting a Workflow. Once the instance starts, its step retries and final import result are visible in Cloudflare Workflows.

The map workflow resolves image services before saving to Live. It checkpoints
the save before scheduling parent manifests, so retrying the scheduling step
does not repeat the map replacement. Set the processing Worker's
`LIVE_IMPORT_SECRET` to the same value configured on Live for that environment
before deploying the async REST endpoint. Change the concurrency limit in the
selected environment’s `workflows` entry in `wrangler.jsonc`.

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
versions. Once the scan is accepted, the import continues to schedule thumbnails.
The scan processes metadata independently and records its own success or failure.
A later import can start a successor if the shared scan failed.

To add a processor, add a file beside
[`year.ts`](../../packages/iiif-inspector/src/processors/year.ts), declare its
`kind`, `version`, and `resourceTypes`, and register it in
[`processors/index.ts`](../../packages/iiif-inspector/src/processors/index.ts).
Increment its version when its inference rules change. On the next queued
import the worker skips results with a current source checksum and processor
version, including null results.

## Image thumbnails

The queue and the backfill generate one thumbnail set per active image used by
a latest, non-archived map, including maps without a geographic footprint.
When saved IIIF image information is missing or fails validation, both fetch
the service’s `info.json`, validate its identity, and save the document and
checksum before rendering. A later retry reuses that document. The metadata
request follows redirects on the service hostname. An invalid response or a
conflicting service ID fails the job and leaves the saved data unchanged.

When an information document names a different service, both paths check
the stored dimensions and origin. They accept known aliases or a single layer
of slash encoding confirmed by matching parsed metadata from both endpoints.
They keep the edited image ID and reject conflicts with independent images.

The workflow requests a JPEG close to 1024 pixels on the longest edge.
For fixed-size services it chooses the closest supported rendition within
the input budget (2500 pixels on the longest edge and at most 3 million pixels). For tile-only
services it assembles a bounded grid of JPEG tiles. jSquash encodes WebPs
at quality 82 with maximum long edges of 256, 512 and 1024 pixels.
Each keeps the aspect ratio and available resolution of the source. Append `/{imageId}/{size}.webp` to
the hostname for the environment.

| Environment | Public hostname              | R2 bucket                |
| ----------- | ---------------------------- | ------------------------ |
| Development | `dev.thumbnails.allmaps.org` | `allmaps-thumbnails-dev` |
| Production  | `thumbnails.allmaps.org`     | `allmaps-thumbnails`     |

Concurrent thumbnail jobs for one image share a database lock so only one fetches and encodes the image.
After all three R2 uploads succeed, the publisher records one image row of kind
`thumbnails` in `iiif.derived_metadata`. Its JSONB `value.sizes` lists the URL
size, actual width and actual height of each rendition. Images smaller than a
requested size keep their original dimensions. The source checksum and processor
version determine whether the set is current.

The migration drops the old publication timestamp. After deploying the updated
readers and writers, run the production thumbnail backfill without a limit to
regenerate all eligible images, including previously published sets. Retries
overwrite the same R2 keys and skip completed current sets.

Set `THUMBNAILS_ENABLED` to `true` or `false` in the root environment file.
The API release reads `.env.dev` on `develop` and `.env.production` on `main`
and applies the value to both the [Live publisher](../../apis/live/README.md#queue-image-thumbnails)
on Railway and the processing Worker on Cloudflare. Each hosted Worker has
its own `THUMBNAILS` R2 binding and both queue producers.

With generation disabled, Live skips thumbnail requests on edits, imports
skip thumbnail scheduling, and the Worker skips thumbnail and prominent
color jobs. Imports, year inference and map analysis still run. The production
thumbnail backfill also checks the setting before writing. Dry runs can still
count eligible images.

For local testing, set `THUMBNAILS_ENABLED=true` in `.env.localhost.local`
and restart both the API runner in PGlite socket mode and the local Wrangler
Worker. Wrangler uses its local R2 storage. Local generation defaults to off.

## Backfill existing resources

Deploy the updated processing worker before submitting year jobs. From the
repository root, run `pnpm build:apis` once. Set `DATABASE_URL`
for the target database. The command reads `.env.<environment>`, then
`.env.<environment>.local`. Exported shell variables take precedence.

| Local command | Additional credentials |
| --- | --- |
| Any dry run | None |
| Submit years, map analysis or colors | `CLOUDFLARE_ACCOUNT_ID`, `BULK_QUEUE_ID` and `IIIF_QUEUE_TOKEN` |
| Publish thumbnails | Queue credentials above, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` |

For thumbnail uploads, create an R2 **Object Read & Write** token scoped to
`allmaps-thumbnails`. Use its **Access Key ID** and **Secret Access Key** for
the S3-compatible API.

```sh
pnpm iiif:backfill years --env dev --dry-run
pnpm iiif:backfill years --env dev --limit 10
pnpm iiif:backfill thumbnails --env production --dry-run
pnpm iiif:backfill thumbnails --env production
```

A dry run counts eligible manifests or images and shows how many the limit
would select. Thumbnail dry runs also report how many eligible images have saved
image information and how many lack it. Dry runs skip validation, so some
saved records may still need a fetch.

Each year message covers one saved manifest and its canvases.
The backfill skips a manifest when its year row matches the saved source
checksum and both the manifest and canvas processor versions are current.
This includes completed scans that found no years.

The production thumbnail backfill uses Sharp on the GitHub runner. It pages
through 100 eligible images at a time, processes one image at a time and
spaces rounds for the same publisher by at least two seconds. It uploads
the same three WebPs directly to the production R2 bucket. R2 requests
retry twice after a network error, timeout, HTTP 408, HTTP 429 or server
error, waiting one second and then two seconds. If an upload still fails,
the image stays eligible and the runner continues. Permission errors and
other permanent R2 errors stop the run. Scheduled runs warn about individual
failures, but fail if all attempts fail, a checkpoint request fails or the
runner cannot enqueue colors for a published image.

**Backfill IIIF thumbnails** runs on `main` every six hours at 00:17, 06:17,
12:17 and 18:17 UTC. Scheduled and manual runs share a concurrency group.
Only scheduled runs read and write `_backfill/after.txt` in the public
`allmaps-thumbnails` bucket. Each new scan starts after a random 16-digit hexadecimal
ID and wraps once to cover the full range. The checkpoint stores the last ID of
a completed page and the starting ID, separated by a colon. Older checkpoints
with only a cursor still resume to the end of the range. Each run aims to stop at a page boundary after 5½ hours. If GitHub
stops it at six hours, the next run rechecks the interrupted page and
skips images that already have current thumbnails.

At the end of the scan, the runner clears the checkpoint. The next scheduled
run picks a new starting point, including failed and deferred images. To start
over sooner, remove the checkpoint between runs. To switch to daily recovery
once the backlog clears, change the cron expression in
`.github/workflows/backfill-iiif-thumbnails.yml` to `17 0 * * *`.

The runner counts HTTP 403 responses separately from server errors, HTTP 408,
unexpected HTML and timeouts. Eight forbidden images or three transient
failures without a successful image pause the hostname for five minutes.
The next eligible image after the pause acts as a probe. Further failed probes
extend the pause to 15 minutes, then an hour, then the rest of the run.
A successful image resets the counters. HTTP 429 pauses requests immediately
for at least the Retry-After interval. Without a valid interval, or on a
publisher challenge, the runner skips the host for the rest of the run.
Each run logs attempts, completions, failures and deferrals per hostname.

### Run a production backfill from GitHub

In **Actions**, select **Backfill IIIF years**, **Backfill IIIF thumbnails** **Backfill map analysis** or **Backfill map prominent colors**,
then **Run workflow** on `main`. Leave **Dry run** checked to count eligible
resources. For a trial, uncheck it and enter a **Limit** such as `10`.
A blank limit selects all eligible resources.

Set the `DATABASE_URL` secret for all four jobs. Write runs use
`CLOUDFLARE_ACCOUNT_ID`, `BULK_QUEUE_ID` and `IIIF_QUEUE_TOKEN`,
falling back to `CLOUDFLARE_API_TOKEN` for the queue token. Publishing thumbnails
also requires the bucket-scoped `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`.


## Local development

From the repository root, start the API runner with a shared PGlite database:

```sh
pnpm dev:apis --pglite-socket
```

In a second terminal, start the local queue consumer:

```sh
pnpm --filter @allmaps/processing dev
```

Send a bulk batch to the local Worker, replacing the example URL with a reachable image service's info.json:

```sh
curl -i http://127.0.0.1:8787/__dev/processing \
  -H 'Content-Type: application/json' \
  -H 'X-Allmaps-Processing: bulk' \
  -d '[{"body":{"type":"import","resourceType":"image","url":"https://example.org/iiif/map/info.json"}}]'
```

A 204 response confirms the local queue accepted the batch. The API runner reads the resulting images and manifests from the same PGlite database.

## First deployment

Roll out development first, then production. Merging to the corresponding
branch triggers an API release, so prepare that environment before merging.

1. Pause new backfills. Wait for the old `iiif-processing` queue (or
   `iiif-processing-dev`) and its Workflow to drain. Check outstanding
   Workflow instances separately, including queued, running, sleeping and
   paused instances. Check the dead-letter queue for failures.
2. Verify both new queues in the table above exist. Set `BULK_QUEUE_ID`
   to the ID of the new bulk queue in the CLI environment and the production
   GitHub environment. Keep the existing `IIIF_QUEUE_TOKEN` credential.
3. Bootstrap `processing-develop` or `processing` with that environment's
   `LIVE_IMPORT_SECRET` matching Live. Use the same R2 and Hyperdrive bindings
   as the old Worker. For the first deployment, pass a private JSON file
   containing only `LIVE_IMPORT_SECRET` using [Wrangler secrets](https://developers.cloudflare.com/workers/configuration/secrets/).
   Keep the file outside the repository. Run just the command for the target
   environment from this checkout.

   ```sh
   pnpm --filter @allmaps/processing run deploy:dev --secrets-file /private/path/development.json
   pnpm --filter @allmaps/processing run deploy --env '' --secrets-file /private/path/production.json
   ```

   Wrangler configures
   both Workflows, consumers and their `-dead` queues. Grant the release token
   access to the new Worker. Preflight checks its Hyperdrive binding.
4. Release the APIs. Verify an Editor change starts interactive work and a
   small map import starts bulk work, including their follow-ups. Resume
   backfills after checking the new queues. Keep the old Worker and queues
   available for rollback and any work received during the switch. Check
   that they have drained again before retiring them separately.

Subsequent API releases run `wrangler deploy` for the selected environment.
This applies both Workflow concurrency limits and the queue consumer settings
from `wrangler.jsonc`. The Worker version tag identifies the GitHub Actions run
and attempt. The [release token](../../.github/API_RELEASES.md#one-time-configuration)
must be able to update Workflows and queue consumers.

## Prominent map colors

After the 512 px thumbnail is published, the producer sends a map-colors message
on the originating queue with a two-minute delivery delay. Live requests the
same processing path after saving a new or changed mask on an image with
published thumbnails. The delay for each map processor is defined in
`mapProcessors` in `@allmaps/api-shared/processing`.

Each message carries up to eight map IDs with their input checksums. The
checksum covers the mask, image dimensions and published thumbnail. A
control-point edit preserves it. The worker decodes the thumbnail once for
maps whose inputs still match and whose result is pending. Reverting a mask
can therefore let an earlier message compute the colors before the new delay
expires. Later deliveries skip the completed result. Cloudflare Queues handles
the delivery delay and the existing Workflow retries failed work.

The detector samples every other pixel in both directions inside each mask,
groups similar shades within a CIELAB distance of 10, and returns the two
largest groups with their mean RGB and share of all sampled pixels.

Deploy the database migration before the new readers and writers. The
**Backfill map prominent colors** workflow uses existing published thumbnails.
Its CLI equivalent is `pnpm iiif:backfill prominent-colors --env production`.
Use `--dry-run` to count eligible images and `--limit` to bound the run.
Older inputs can run immediately. Recent inputs wait for the remaining quiet
period. Rerunning the backfill also recovers pending work after a failed queue
submission. Thumbnail backfills now need the same queue credentials as other
producers in addition to the existing R2 credentials.

## Map analysis

Live asks REST to queue analysis after saving an image. Each message identifies
one active map and its revision checksum. A map needs at least three GCPs with
both resource and geographic coordinates. Cloudflare delays delivery until the
saved revision has been quiet for 60 seconds. Superseded, archived, and already
processed revisions are skipped before calling the analyzer. Analysis can run
as soon as a map is eligible, independently of thumbnail availability.

Map and annotation responses expose `_allmaps.analysis` once the current
revision has a result. The `warnings` and `errors` arrays contain distinct codes
and are both empty when the analyzer finds no issues. The database retains all
findings, including informational ones, messages, available point locations,
signed affine shear in degrees, mean area and angular distortion, and local
values for distortion warnings. Area distortion uses the analyzer's log2sigma
scale and angular distortion is in degrees.

Use **Backfill map analysis** or the CLI to populate missing results. The
backfill counts maps, honors the same quiet period, and sends work through the
queue. An existing, current result is skipped on subsequent runs.

Backfill messages for the same image, map, snapshot version, checksum and
analysis processor version share a Workflow ID. Restarting a scan can send
another queue message, but it joins the existing Workflow. If the previous
attempt errored or was terminated, the next submission starts one shared
successor. The snapshot version lets a later edit restore an earlier checksum.
Live edits keep their queue message IDs. Messages queued before this change
also keep their original IDs.

```sh
pnpm iiif:backfill map-analysis --env production --dry-run
pnpm iiif:backfill map-analysis --env production --limit 100
```
