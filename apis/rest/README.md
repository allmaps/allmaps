# Allmaps REST API

See [Hyperdrive setup](../HYPERDRIVE.md) for database connections and local
development, and [cache policies](../CACHE-POLICIES.md) for the endpoint audit.

## Statistics

The Console homepage reads daily snapshots and activity from the statistics API.
Signed-in users can list their available organizations with `GET /statistics/scopes`.
Admins and collaborators can read global counts at `GET /statistics` and the
organization breakdown at `GET /statistics/organizations`. Organization members,
admins and collaborators can read `GET /organizations/:organizationId/statistics`.
Organization totals follow the organization's currently configured domains.

Admins and collaborators can list domains with images or manifests at
`GET /statistics/domains`. The latest daily snapshot supplies counts and the
percentage of images georeferenced. Maps count toward the image domain and
manifests toward their own domain. Organization links reflect current assignments.

Append `/history` to either counts endpoint and pass inclusive UTC dates in
`from` and `through` plus an `interval` of `day`, `week`, `month` or `year`.
For example, `GET /statistics/history?from=2026-01-01&through=2026-03-31&interval=month`
returns one entry per month with recorded data. Ranges are limited to ten years.
Weeks start on Monday. The first and last periods include only days inside
the requested range. `availableDays` counts days with data.

Activity counts use the earliest retained records. Each period includes the
last measured totals (`stockDay` and `measuredAt`), or nulls when only activity
was backfilled. The snapshot and breakdown endpoints return HTTP 503 before
the first snapshot. The breakdown includes unassigned domains under a null ID.
All statistics endpoints require a session and return `private, no-store`.

## Inferred map year

REST maps can include an inferred year in `_allmaps.year`.
The API uses numeric estimates from the current IIIF source and year processor.
A canvas year takes precedence over a manifest year. The field is omitted if
no year is available or if estimates at the preferred level disagree.

## Images without maps

Image responses include `containsMaps`, including images nested in canvases
and manifests. This nullable boolean is projected from the versioned ShareDB
document: `null` means unknown, `false` means explicitly classified as containing
no maps, and `true` means the document contains maps.

`GET /images?georeferenced=false` excludes images with `containsMaps: false`,
as well as images with current maps. The same filter applies to random images,
organization images, and random images selected per organization, before limits
are applied. Omitting `georeferenced` still includes images classified as
containing no maps. `georeferenced=true` continues to require current maps.

Classification is edited through ShareDB, with no REST mutation endpoint.
See the [Live API documentation](../live/README.md#image-classification) for
document shapes and persistence behavior.

## IIIF image aliases

`GET /images/:imageId` returns the image record for a canonical ID. For a known
alias it returns a short-lived `302` to that record. New image IDs hash the exact
service URI declared in the preferred service's `info.json`. Dimensions come
from the same response. Registering a manifest stores its canvas links without
requesting image metadata. Editor looks up candidate service IDs with GET, follows known aliases and
reads the publisher's info.json. It can reuse a saved copy through
`GET /images/:imageId/info.json` if the publisher is unavailable.
Services listed together on a painting body can share
an image when the manifest publisher controls their domains. Discovery uses
the preferred service when neither service has edits. If one group has edits,
it stays canonical. If both groups have edits, discovery returns `409` and
both documents remain accessible. Existing images can be read before they
have alias rows.

Each manifest–canvas link stores the publisher’s trusted group in
`image_service_uris`. An empty array means registration found no trusted
group. A null value identifies a link created before service indexing.
The manifest detail response reports `imageServicesIndexed` per canvas.
Editor can inspect existing service records before a canvas has been indexed.

An administrator can move an image when its IIIF service URI changes. For
example, if `https://maps.example.org/iiif/2/sheet-7` moves to
`https://maps.example.org/iiif/3/atlas-sheet-007`, send the current Allmaps
image ID in the path and the destination’s `info.json` URL in the body.

```http
PATCH /images/7a06f5f02697de35
Content-Type: application/json

{"infoJsonUrl":"https://maps.example.org/iiif/3/atlas-sheet-007/info.json"}
```

Allmaps derives the new canonical image ID from the service URI declared in
that document. In this example the response is
`{"id":"66074fe40d552035","uri":"https://maps.example.org/iiif/3/atlas-sheet-007"}`.

The operation compares the destination’s pixel dimensions with the source’s saved `info.json`.
If the source metadata is missing, Allmaps resolves it before comparing. A size
mismatch returns `409`. A successful move preserves the current maps and Canvas
links and repoints the alias group. An existing alias can be promoted, including one
opened in Editor with an empty initial document. A destination with edits or
map history returns `409`. If recent edits are still being persisted, retry after
they appear in the REST API. Clients editing the old document must reopen the
image after the move. Version URLs keep their original document IDs. Saved
images in lists follow the move, and pinned map versions keep their original
image and checksum.

The schema migration creates an empty alias table. Reconciliation of historical
documents is a separate operation. A future institution-scoped bulk route can
dry-run URL substitutions and invoke the same single-image migration per result.

## Image thumbnails

Maps and annotation bodies include `_allmaps.image.thumbnail` when the source
image has a current, nonempty set of published thumbnails. Each entry follows the
[IIIF Presentation 3 thumbnail format](https://iiif.io/api/presentation/3.0/#thumbnail)
and includes the WebP URL as `id`, `type: "Image"`, `format: "image/webp"`,
and the encoded `width` and `height` in pixels. Entries
are ordered by rendition size (256, 512, 1024). An image smaller than a requested
size keeps its original dimensions.

The API builds each URL from `PUBLIC_THUMBNAILS_BASE_URL`, the canonical image
ID, and the rendition size, for example
`https://thumbnails.allmaps.org/{imageId}/512.webp`.

## Map colors

Maps and annotation bodies include `_allmaps.prominentColors` once the current
mask and published thumbnail have been processed. The array contains up to two
colors ranked by share of the sampled, nontransparent pixels inside the map
mask. The API rounds each share to at most three decimal places.
A result such as `[{"rgb":[224,210,180],"share":0.65}]` means that
65% of sampled pixels belong to that color group. The API omits the field
while a replacement is pending. A mask with no sampled pixels yields `[]`.

## Map analysis

Maps and annotation bodies include `_allmaps.analysis` once the current map
revision has been analyzed. Each warning or error code appears once, even if
it applies to several points. For example, a map with excessive affine shear
can return `{"warnings":["polynomial1sheartoohigh"],"errors":[]}`. Both arrays
are empty when the analyzer finds no issues. The API omits `analysis` while a
result is pending or the map has fewer than three complete control points.

## Develop OAuth callback proxy

The existing develop OAuth applications and registered callbacks remain in use.
Better Auth's OAuth Proxy transports the provider result through the fixed
`https://dev.api.allmaps.org/auth/callback/{provider}` callback. A trusted preview
creates its own user/session in its own database. No new provider app, email
service or shared administrator password is introduced.

### Activation and production

The plugin is absent unless `OAUTH_PROXY_ENABLED=true`. Activation requires:

- `OAUTH_PROXY_URL=https://dev.api.allmaps.org` exactly.
- A dedicated random `OAUTH_PROXY_SECRET` of at least 32 characters, distinct
  from each deployment's `BETTER_AUTH_SECRET`. All participating trusted
  environments share this proxy secret; their main signing secrets stay separate.
- A comma-separated `OAUTH_PROXY_ALLOWED_ORIGINS`, initially
  `https://pr-*.preview.api.allmaps.org,https://pr-*.preview.console.allmaps.org`.
- HTTPS Allmaps auth URLs, with a non-production cookie prefix for previews.

Production URLs and the `allmaps` production cookie prefix are rejected if
activation is attempted. Only the scoped `pr-*.preview.api.allmaps.org` and
`pr-*.preview.console.allmaps.org` wildcard origins are allowed; broader
wildcards and external origins are rejected.
Normal develop login redirects use the `https://dev.*.allmaps.org` pattern
and the develop homepage origin, without enumerating individual services.
The scoped preview patterns do not include production apps.
The top-level production Wrangler configuration has no activation variables.
Merging code alone does not turn the feature on in production.

The develop-only Wrangler vars enable the feature. The develop Cloudflare build
must run `node ../../scripts/prepare-develop-oauth.ts && pnpm run deploy:dev`
from `/apis/rest`, with the dedicated proxy secret stored as a secret build
variable. The helper provisions only the `rest-develop` runtime secret through
Wrangler stdin before deploying code. Ordinary production builds do not invoke
this helper. Never log or commit the proxy secret.

Better Auth is pinned to 1.7.7, with its Zod dependency aligned to avoid duplicate
schema types in generated public declarations. Coordinator and previews must use
the same Better Auth version. Restart sign-in attempts started before rollout.
The existing account-linking policy is unchanged and OAuth state remains in
the database.

### Preview provisioning

The `console-statistics-preview` Neon branch is a copy of develop. The dedicated
`console-preview` and `rest-preview` Workers are separate from existing Workers.
The intended hostnames are `pr-<identifier>.preview.console.allmaps.org` and
`pr-<identifier>.preview.api.allmaps.org`. The REST preview must use the dedicated preview
Hyperdrive/database, its own main secret and cookie prefix, and the shared proxy
secret. Provider client IDs are public and may be configured on the preview.
GitHub only needs its client secret on the fixed callback server; explicitly
enabled proxy previews may configure just the GitHub client ID. Google requires
both its client ID and client secret on the preview as well, because Better Auth
checks both before generating the authorization URL. An ID-only Google
configuration is accepted in proxy previews but leaves Google login disabled.

Preview origins and the shared proxy secret are for trusted first-party branch
code. Do not inject them into arbitrary contributor or fork previews: a holder
of the proxy secret has authentication authority across participating deployments.
A preview URL is publicly reachable, while private statistics remain protected by
normal sign-in and role/membership checks.

### Validation

`test/apis/test/oauth-proxy.test.ts` exercises the production guard and the full
provider/develop/preview redirect flow with separate PGlite databases. Provider
network calls are mocked; state handling, encrypted transport and session writes
are real. Ordinary Google login, session and account-linking tests also run.
No deployed browser login has been verified before the develop PR is merged and
the preview code is deployed.

## Browser access

REST returns credentialed CORS headers for its own origin and HTTPS origins
with exactly one subdomain under `allmaps.org`. For example, Viewer and Latest
can use the signed-in user's session. The response echoes the exact origin.
The development REST API also accepts `https://dev.<app>.allmaps.org`, where
`<app>` is a single DNS label. New apps using this convention are covered
automatically. The apex domain, other nested subdomains, and nonstandard ports
are outside these rules. A localhost REST instance also trusts HTTP localhost
origins for local Console development.

Public reads are available cross-origin without credentials. Browser writes require a trusted origin. Direct CLI and
server-side requests without a browser origin continue to use normal route
authentication and permissions.

## Collaborator accounts

Administrators can assign the Collaborator role through the Console user profile
or `POST /auth/admin/set-role`. REST includes `collaborator` as the account's role
in user and session responses. Collaborators can list user accounts and organizations.
Listing accounts includes email addresses, memberships and ban details.
Access to another user’s individual account page remains restricted to admins.

## API item and page limits

Bounded collection queries default to 50 items. Supply a positive integer for
`limit` to request a different size. The API caps the result
according to the caller. REST and Annotations use the same limits.

| Caller | Maximum items per request | Maximum pages per traversal |
| --- | ---: | ---: |
| Public or anonymous session | 50 | 5 |
| Signed-in user | 100 | 10 |
| Collaborator | 500 | 100 |
| Member of a qualifying plan querying that organization | 500 | 100 |
| Allmaps admin | 500 | 100 |

Contributor, Supporter, and Innovator qualify for the organization limit.
Members use their account limit outside that organization. Complete map and
annotation responses for an individual IIIF resource still include every map.

## Cursor pagination

Add `cursor=*` to the first GET request when you want to browse more than one
page. For example, `/maps?modifiedAfter=2026-01-01&limit=20&cursor=*` returns
the 20 most recently edited matching maps. Follow the URL marked `rel="next"`
in the HTTP `Link` header. The traversal ends when that header is absent,
including when the caller reaches their page cap.

| API                  | Collection                              | Supported filters for browsing                                                     |
| -------------------- | --------------------------------------- | ---------------------------------------------------------------------------------- |
| REST                 | `/users` (admins and collaborators)     | Sort by `name`, `email`, `role`, `organizations` or `createdAt`                    |
| REST                 | `/organizations`                        | Sort by `name`, `plan`, `slug`, `domains`, `members` or `createdAt`                |
| REST                 | `/organizations/:organizationId/images` | Requires `georeferenced=false`, in image ID order                                  |
| REST and Annotations | `/maps`                                 | Recent edits, optionally filtered by `modifiedAfter`                               |
| Annotations          | `/organizations/:slug`                  | Recent organization edits, optionally filtered by `modifiedAfter`                  |
| Annotations          | `/maps`                                 | `intersects=latitude,longitude` with optional `maxArea`, in descending scale order |

Admins and collaborators can use `limit=-1` on `/users` and `/organizations` to
return every matching record in one response. Omit `cursor` for these requests.
Positive limits and other endpoints retain the caps above.

The `organizations`, `domains` and `members` sort keys use counts. Sorting by
member count requires access to every requested organization's member list.

Both directories default to `sort=name` and `dir=asc`, with or without a cursor.
Text comparisons ignore case. Set `dir=desc` to reverse the order. For example,
`/users?sort=createdAt&dir=desc&limit=20&cursor=*`
starts with the newest accounts. `/organizations?sort=plan&dir=desc&cursor=*`
lists Innovators, Supporters, Contributors, then organizations without a plan.
Ties use the record ID in the same direction. Start with `cursor=*` again when
changing the sort column or direction. For user name and email sorts, the API
looks up the previous page’s last account by ID to keep personal details out
of links. If that account is removed, restart pagination.

An ordinary request uses the existing query and item limit. Explicit cursor
requests on unsupported endpoints or with unsupported filters return HTTP 400.
All pages retain the route’s usual response body. Browser clients can read
the `Link` header through CORS.

Cursors expire 24 hours after the first page. The API signs them with
`BETTER_AUTH_SECRET` and verifies the endpoint, filters, order and effective
page size. Rotating that secret invalidates existing cursors. Invalid or
expired tokens return HTTP 400. Each page applies the caller’s current access
and returns HTTP 403 if the cursor exceeds their allowance.

Each request reads current data. Maps sort by most recent update time or by
scale for a point search, with the full map key breaking ties. A map edited
while browsing can move to an earlier page. Start a new traversal to refresh
the results or change filters.

The `20261130214553_pagination-ordering` migration adds the indexes for the
organization and user directories and extends the latest georeferenced maps
index with the map key. Organization names support up to 255 Unicode characters
so the full name fits in the index and in pagination links. The migration checks
existing names before building the indexes. To identify names that need to be
shortened before rollout, run:

```sql
SELECT id, slug, char_length(name) AS name_length
FROM organizations
WHERE char_length(name) > 255;
```

## Organization permissions and IIIF imports

Organization memberships use `owner` and `member`. The role migration keeps
existing owners, converts legacy organization admins to owners, and normalizes
other membership roles. Global account roles are unaffected.

| Action                                                    | Organization member | Organization owner                              | Collaborator | Allmaps admin |
| --------------------------------------------------------- | ------------------- | ----------------------------------------------- | ------------ | ------------- |
| View organization members                                 | Own organization    | Own organization                                | Any          | Any           |
| Edit name, logo, homepage, or location                    | No                  | Own organization                                | Any          | Any           |
| Add and remove regular members                            | No                  | Own organization                                | Any          | Any           |
| Manage owners, domain rules, slugs, or collection display | No                  | No                                              | Any          | Any           |
| Create or delete an organization, or change its plan      | No                  | No                                              | No           | Any           |
| Import IIIF images and manifests                          | No                  | Own organization with eligible plan and domains | Any          | Any           |

An organization must keep its last owner. Use the REST organization routes for
settings and membership changes. Better Auth's organization write routes and
account deletion are disabled so they cannot bypass these rules.

`POST /images` and `POST /manifests` require an admin or collaborator.
Organization owners may use `POST /organizations/:organizationId/images` and
`POST /organizations/:organizationId/manifests` on their own Contributor,
Supporter, or Innovator organization. Source URLs, redirect targets, and IIIF
resource IDs must match configured organization domains. A scoped import can
refresh an existing IIIF resource.

Georeference imports through `POST /maps` and `PATCH /maps/:mapId` require an
Allmaps admin. `POST /maps` validates the complete upload (up to 100 KiB) and
returns an empty HTTP 202 after the IIIF queue accepts it. The processing Worker
resolves image services, saves maps in Live, and schedules parent manifest imports.
By default (`overwrite=true`), each upload replaces all maps on each submitted
image. Concurrent replacements for the same image apply in completion order.
Use `POST /maps?overwrite=false` with the same body to skip images that already
have maps at save time. Console uses this option for “Import only images without maps”.
Invalid or repeated `overwrite` values return HTTP 400 before queueing.

`PATCH /maps/:mapId` waits for Live to save the update and returns the saved map.
REST, the processing Worker and Live use the same `LIVE_IMPORT_SECRET`.
See the [Live API setup instructions](../live/README.md#configure-http-imports).

Image import POSTs accept a service base URL or its `info.json` URL.
Import POSTs return an empty `202` after the queue accepts the resources.
A malformed HTTP URL returns `400`. If an individual message exceeds the
queue size limit, REST returns `413` before queueing any of the submission.
Queue submission failures return `503`.

Opening a resource in Editor only reads data. After ShareDB commits a user edit, Live submits the image and optional manifest with their parsed checksums to the authenticated `POST /internal/iiif/imports/:imageId` endpoint. Matching sources with the required canvas association skip the queue at any age. The worker verifies the publisher copy and its relationship to the edited image. Document creation and automatic map-format upgrades do not request imports.
