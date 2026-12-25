# @allmaps/iiif-import

Import a public IIIF collection from your laptop through the Allmaps REST API.
Requires Node.js 24+ and pnpm 10. Run the commands below from the repository root.
Install workspace dependencies with `pnpm install` first.
If the IIIF parser's `dist` output is missing in a fresh checkout, build that
dependency with `pnpm --filter @allmaps/iiif-parser run build`.

The tool supports IIIF Presentation 2 and 3, nested and embedded collections,
and IIIF 2 `first`/`next` pagination. It deduplicates manifest URLs and avoids
collection cycles. Discovery finishes before any imports begin; a discovery
failure stops the run with the failing collection URL.

## Preview the Bodleian collection

```sh
pnpm --filter @allmaps/iiif-import run import \
  https://iiif.bodleian.ox.ac.uk/iiif/collection/maps \
  --api-url https://api.allmaps.org \
  --dry-run
```

Dry runs require no credentials, print manifest URLs to stdout and counts to
stderr, and make no API requests or checkpoint writes. The Bodleian Maps and
Atlases collection contained 829 manifest references when inspected on
October 2, 2026. Atlases can contain many canvases; one manifest is not always
one map image.

## Authentication

The global `POST /manifests` endpoint requires an Allmaps **admin** or **collaborator** session.
An ordinary logged-in user cannot import through this route.

1. Open the API's `/login/github` URL in your browser and sign in. For
   production, use `https://api.allmaps.org/login/github`.
2. Open browser developer tools, select Network, and reload the API root page.
3. Copy the complete `Cookie` request header from that authenticated API
   request. Copy the actual cookie names, including any secure prefix.
4. Set `ALLMAPS_SESSION_COOKIE` in your terminal. This zsh command prompts for
   the value without putting it in shell history or displaying it:

```sh
read -rs 'ALLMAPS_SESSION_COOKIE?Paste the Cookie header: '
export ALLMAPS_SESSION_COOKIE
```

The cookie is sent only to the explicitly configured API. Authenticated API
requests do not follow redirects. Cookie values are redacted from errors and
are never stored in checkpoints. The tool does not implement login or store
credentials; a future Allmaps CLI login command can supply its own session.

## Import and resume

Try one manifest first:

```sh
pnpm --filter @allmaps/iiif-import run import \
  https://iiif.bodleian.ox.ac.uk/iiif/collection/maps \
  --api-url https://api.allmaps.org \
  --state ./bodleian-import.jsonl \
  --limit 1
```

Then run the same command without `--limit 1` to import the rest. The accepted
trial is skipped automatically. Rerunning with the same checkpoint skips all
accepted or successful manifest URLs and retries failed or unfinished ones.

```sh
pnpm --filter @allmaps/iiif-import run import \
  https://iiif.bodleian.ox.ac.uk/iiif/collection/maps \
  --api-url https://api.allmaps.org \
  --state ./bodleian-import.jsonl
```

The CLI submits up to 100 manifest URLs per POST. HTTP 202 means the API
accepted the batch for processing or already has current data. The CLI counts
these URLs as `accepted`. It does not wait for workers to finish or detect
later processing failures. Single submissions also support older APIs that
return a manifest ID and URI. These count as `successful`.

Workers fetch manifests and index canvases, image services and relationships.
The import does not create georeferenced maps, download image pixels or
persist the collection hierarchy.

The JSONL checkpoint starts with the collection URL, API target and format
version. Each batch appends one result line per URL. Use a separate checkpoint
per collection and API target, with only one writer at a time. To resume an
older JSON checkpoint, pass its original path with `--state`. The first new
result converts the file to JSONL in place, keeping its filename.

## Options and failures

| Option              | Behavior                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `--api-url <url>`   | Required REST API base URL; no implicit production target                                   |
| `--state <path>`    | Checkpoint path; defaults to `./allmaps-import-state.jsonl` in the tool's working directory |
| `--dry-run`         | Discover and list URLs without importing                                                    |
| `--batch-size <n>`  | Maximum URLs per POST (default 100)                                                         |
| `--concurrency <n>` | Parallel batch requests (default 1)                                                         |
| `--limit <n>`       | Select the first n unique manifest URLs after discovery                                     |
| `--help`            | Print usage                                                                                 |

Network errors, HTTP 429, and
HTTP 5xx receive up to three retries with exponential backoff and support for
`Retry-After`. Each HTTP attempt has a two-minute timeout. HTTP 401/403 stops
new submissions; concurrent requests already in flight can finish and save.
A failed request marks all URLs in that batch as failed. Other batches continue.
Use `--batch-size 1` on resume to isolate individual failures. A run
with failures exits nonzero. Checkpoint write errors stop the run as well.

If your session expires, obtain a fresh Cookie header, update the environment
variable, and rerun with the same state file. If an interrupted POST completed
on the server before its checkpoint was saved, resuming may submit it again.

## Reuse and checks

`src/import.ts` exports `importCollection()` and `discoverManifestUrls()`.
Discovery, HTTP submission, and the command wrapper are separate. Programmatic
callers can inject `fetchFn`, `sleep`, and `onProgress`; the future `allmaps import`
command can reuse these functions and add its own login workflow.

```sh
pnpm --filter @allmaps/iiif-import run test
pnpm --filter @allmaps/iiif-import run types
pnpm --filter @allmaps/iiif-import run lint
```
