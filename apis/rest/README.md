# Allmaps REST API

See [Hyperdrive setup](../HYPERDRIVE.md) for database connections and local
development, and [cache policies](../CACHE-POLICIES.md) for the endpoint audit.

## IIIF image aliases

`GET /images/:imageId` returns the image record for a canonical ID. For a known
alias it returns a short-lived `302` to that record. New image IDs hash the exact
service URI declared in the preferred service's `info.json`. Dimensions come
from the same response. Registering a manifest stores its canvas links without
requesting image metadata. When Editor opens an image for editing, it sends
`PUT /images/:imageId` with `{"url":"…/info.json","resolve":true}` to obtain
the current document URI and full metadata. Verified metadata is reused.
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
Editor refreshes a previously registered manifest when it first encounters
an unindexed canvas with multiple services.

An administrator can move one image with `PATCH /images/:imageId` and a body
such as `{"url":"https://library.example/iiif/new-id/info.json"}`. The operation
compares the destination’s pixel dimensions with the source’s saved `info.json`.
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

## User roles and limits

Authenticated accounts have the `user`, `collaborator`, or `admin` role.
Assigning or removing Admin requires updating `users.role` directly in the database.
Admins can assign or remove Collaborator in the Console using
`PATCH /users/:userId/role`, which accepts only `user` or `collaborator` and cannot
change an Admin account. The built-in `/auth/admin/set-role` endpoint remains
disabled, and Better Auth user creation/update endpoints cannot write roles.
Account deletion through Better Auth is also disabled: its cascading membership
deletes would bypass last-owner protection. Account deletion requires transferring
any sole ownership and cleaning up related data in the database.

| Request context                                     | Maximum results per request | Maximum pages |
| --------------------------------------------------- | --------------------------: | ------------: |
| Public                                              |                          50 |             5 |
| User                                                |                         100 |            10 |
| Collaborator                                        |                         500 |           100 |
| Organization-plan member querying that organization |                         500 |           100 |
| Admin                                               |                         500 |           100 |

Contributor, Supporter, and Innovator have identical import and query-limit
permissions. Ownership does not independently raise query limits. Bounded collection
queries default to 50 results for every role; higher limits must be requested
explicitly. Elevated limits and private account data are not cached publicly.

Page caps apply per query traversal, not as a daily download quota.
At the maximum page size, the caps allow 250 public results, 1,000 user results,
and 50,000 results for each elevated tier per traversal.

## Cursor pagination

Bounded collections accept `limit` (a positive integer, default 50) and `cursor`.
Start with a normal request, for example `GET /images?limit=50`, then follow the
URLs in the `Link` response header. Do not construct cursors yourself or change
filters/page size while following a cursor. Restart without a cursor to change
those options. Requests above the role's item limit are clamped on the first page.

This applies to:

- REST `/images`, `/canvases`, `/manifests`, `/maps`, `/maps.geojson`, `/users`,
  `/organizations`, and `/organizations.geojson`.
- REST `/organizations/:organizationId/images`, `/canvases`, and `/manifests`.
- Annotations `/maps`, `/maps.geojson`, and `/organizations/:slug` (including GeoJSON).

Response bodies retain their existing array, FeatureCollection, or AnnotationPage
shape. Pagination metadata is supplied through headers, exposed through CORS:

| Header                        | Meaning                                                                                                        |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `Link`                        | Available `rel="next"` and `rel="prev"` URLs. An empty page after deletions supplies `rel="first"` to restart. |
| `X-Pagination-Limit`          | Effective items per page, fixed throughout the traversal.                                                      |
| `X-Pagination-Returned-Count` | Number of items in this response, not a dataset total.                                                         |
| `X-Pagination-Page`           | One-based position in this traversal.                                                                          |
| `X-Pagination-Max-Pages`      | Current caller's page cap.                                                                                     |
| `X-Pagination-Limited`        | `true` when more results exist but the page cap prevents a next link.                                          |

There are no exact totals or arbitrary numbered-page jumps. Random sampling routes
remain unpaginated. Single-resource responses, complete image/canvas/manifest map
or annotation responses, and existing list/export routes retain their behavior.

Cursors are HMAC-signed using the existing `BETTER_AUTH_SECRET` with a dedicated
pagination signature prefix. They bind the endpoint, query filters, ordering,
page size, and traversal position. They expire 24 hours after the traversal starts;
following links does not extend this expiry. Rotating the secret invalidates old
cursors. Cursor contents are encoded, not encrypted; they contain sorting keys and pagination metadata, not credentials.

Every request checks a fresh session and, where relevant, the current organization
membership/plan. A role downgrade can reject a previously valid cursor with 403;
invalid, changed, or expired cursors return 400. Paginated responses use
`Cache-Control: private, no-store`.

Queries seek from the cursor boundary and fetch at most `limit + 1` parent rows.
IIIF resources sort by ID; organizations by name and ID; users by creation time and
ID; maps by updated time (or scale for spatial queries) and their full primary key.
Timestamp cursor values preserve PostgreSQL microseconds. Spatial ordering handles
null scales explicitly. Each page reads current data: updates to sort keys can
move records between pages, so a traversal is not a consistent export snapshot.

The `20261130120000_pagination-ordering` migration adds organization/user ordering
indexes and extends the existing latest-georeferenced-map timestamp index with its
primary-key tie-breakers. Apply it through the normal migration workflow before
rolling out pagination. Spatial filtering retains the existing GiST index; real
workload benchmarks should guide any additional scale or relationship indexes.

## Imports

Admins and collaborators can use `POST /manifests` and `POST /images` to import
IIIF resources from any institution. Both accept `{ "url": "…" }` or an array
of those objects. Importing an existing resource refreshes its stored IIIF data.

Organization import endpoints accept admins and collaborators for any organization,
regardless of membership, plan, or domains. Owners can import only into their own
organization with a Contributor, Supporter, or Innovator plan, and only from its
configured domains. Owners without a plan and regular organization members cannot
import. Owners cannot change domains or plans to expand their import rights.

Editor uses `PUT /images/:imageId` and `PUT /manifests/:manifestId` to open
individual sources and resolve their metadata. These requests can run without
an account, including from a different origin when sent without credentials.

Georeference-data imports through `POST /maps` and `PATCH /maps/:mapId` require an
Admin. This is separate from normal collaborative georeferencing in the Editor.
REST forwards these imports using the server-only `LIVE_IMPORT_SECRET`; Live
requires the same credential. Missing configuration disables imports with HTTP 503. User sessions are not forwarded, and redirects are rejected. See the
[Live setup instructions](../live/README.md#configure-the-shared-secret).

Session loading delegates to Better Auth, sharing reads within each request.
Imports, management operations, and query-limit checks use fresh sessions, so
database role revocations take effect on the next request.

## Console and organization permissions

Global roles and organization membership are independent. A user may be a `member`
or `owner` of multiple organizations; global Admin and Collaborator permissions
apply across all organizations.

| Action                                           | User          | Member        | Owner         | Collaborator  | Admin         |
| ------------------------------------------------ | ------------- | ------------- | ------------- | ------------- | ------------- |
| View/edit own basic profile                      | Yes           | Yes           | Yes           | Yes           | Yes           |
| View organization settings and members           | No            | Own           | Own           | All           | All           |
| View other user profiles                         | No            | No            | No            | Yes           | Yes           |
| Edit other user profiles                         | No            | No            | No            | No            | Yes           |
| Edit organization name, logo, homepage, location | No            | No            | Own           | All           | All           |
| Edit slug, domains, collection display           | No            | No            | No            | Yes           | Yes           |
| Change organization plan                         | No            | No            | No            | No            | Yes           |
| Add/remove regular members                       | No            | No            | Own           | All           | All           |
| Assign, demote, or remove owners                 | No            | No            | No            | Yes           | Yes           |
| Create/delete organizations                      | No            | No            | No            | No            | Yes           |
| Assign/remove Collaborator                       | No            | No            | No            | No            | Yes           |
| Assign/remove Admin                              | Database only | Database only | Database only | Database only | Database only |

Anonymous sessions cannot access Console profiles or management. Signed-in users
without memberships see their own profile. Members see their own organizations
read-only. Members and owners can see their organization member lists but cannot
open other users' profiles. Personal lists remain restricted to their account owner.

Adding a member requires an existing account; invitations to unregistered people
are not supported. Owners cannot promote, demote, or remove any owner, including
themselves. Admins and collaborators cannot remove or demote the last owner.
Membership updates/removals lock the organization and recheck permissions before
writing, protecting against concurrent last-owner removal and membership revocation.
Member additions use Better Auth’s organization API. Updates and removals use the
locked transaction because Better Auth requires the actor to be an organization
member, while Allmaps also permits global managers without membership.

Organization writes use the REST endpoints. Duplicate built-in auth write endpoints,
including invitation writes and leaving an organization, remain disabled.
`GET /organizations/:organizationId/permissions` separates view, edit, membership,
owner-assignment, field-specific, and deletion permissions for Console controls.

Apply the `20261021000000_normalize-organization-roles` migration with this change.
It converts legacy organization admin memberships and pending admin invitations to
owner, and collapses legacy combined roles to owner or member. Global roles are
unchanged. The refined permissions require no additional database migration.

## Organization mutations

Organization PATCH requests update only explicitly supplied fields. Omitted
fields retain their existing values, including the plan. Explicit `null` clears
nullable fields, `false` disables collection display, and an empty `domains`
array clears domains. An empty PATCH is a no-op for an existing organization.

Organization creation defaults the plan to `contributor` only when omitted;
explicit `null` creates an organization without a plan. Adding an organization
member defaults an omitted role to `member`. Updating a member's role requires
an explicit valid role.

## Console origin configuration

Set `PUBLIC_CONSOLE_BASE_URL` on the REST Worker to the Console's URL. REST
uses the exact origin of that URL for credentialed browser requests and
mutations. Both checked-in Worker environments use `https://console.allmaps.org`.
If the variable is omitted, only the API's own origin and the local development
rule apply to browser mutations.

## Validation

Run `pnpm --filter @allmaps/api-rest test` for deterministic role, limit, and
import authorization tests. Tests resolve workspace packages to their sources
and require no package build or running development server.

Browser requests with credentials and browser mutations are accepted from the
REST API's own origin and `https://console.allmaps.org`. When the REST API is
running on localhost, HTTP localhost origins are also accepted.
`https://latest.allmaps.org` can send credentials when reading `/maps`, so
signed-in users can request their tier’s higher limits. Public reads remain
available cross-origin without credentials. Server-side and CLI requests without
an Origin header remain supported.
