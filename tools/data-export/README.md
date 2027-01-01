# @allmaps/data-export

Exports public Allmaps data dumps directly from the database.

This tool uses a streaming database cursor and reuses the same conversion
functions as the API:

- `fromDbRow()` from `@allmaps/api-shared`
- `generateFeature()` from `@allmaps/api-shared`
- `generateAnnotation()` from `@allmaps/annotation`

Both modes exclude archived maps and images. The export uses the API’s Drizzle expressions for the year, thumbnail
metadata, analysis summary and prominent colors. The API and streaming query
share a `DbRow` type. These fields must be selected but can be null. The
serializer omits unavailable metadata from `_allmaps` just as the API does.

The global and organization downloads include these fields in `maps.json`,
`maps.ndjson`, `maps.geojson` and `maps.geojsonl`. The flattened GeoJSON and catalog detail tiles
include the year, analysis flag, thumbnail flag and prominent color.

## Environment

- `DATABASE_URL`: Postgres connection string for this export job
- `ANNOTATIONS_BASE_URL`: base URL for annotation/map links, defaults to
  `https://annotations.allmaps.org`
- `PUBLIC_THUMBNAILS_BASE_URL` defaults to `https://thumbnails.allmaps.org`.
- `DATA_EXPORT_MODE` selects `full` (default) or `pmtiles` for export and upload.
- `DATA_EXPORT_OUTPUT_DIR`: output directory, defaults to `./data`
- `DATA_EXPORT_BATCH_SIZE`: cursor batch size, defaults to `500`
- `DATA_EXPORT_R2_DESTINATION`: rclone destination, defaults to
  `r2:allmaps-files`

## Commands

```sh
pnpm --filter @allmaps/data-export run build
pnpm --filter @allmaps/data-export run export
pnpm --filter @allmaps/data-export run export dev
pnpm --filter @allmaps/data-export run export localhost
pnpm --filter @allmaps/data-export run export production
pnpm --filter @allmaps/data-export run pmtiles
```

The `run` script exports from the production profile, generates PMTiles and
uploads the selected files. It passes the resolved mode, directory and
destination to the scripts. When invoking separate commands, set these values
in the shell so the upload uses the same settings as the export.

## GitHub Actions

The `Data export` workflow (`.github/workflows/data-export.yml`) runs the scripts
on a standard Ubuntu runner with Node.js 24, the repository's pinned pnpm
version, rclone 1.76.0, and Tippecanoe 2.79.0. It exports from Neon, generates
PMTiles, then uploads to R2 and checks that remote file sizes match the local files.
Only the export's workspace dependencies are built, with declaration generation
disabled because this job only needs JavaScript.

The workflow installs rclone from its pinned official release and verifies the
archive's SHA-256 checksum. Ubuntu's rclone 1.60.1 sends a version-specific
`HEAD` request after uploading, which R2 rejects with `501 Not Implemented` even
though the upload succeeded. The pinned version keeps the post-upload metadata
check without requesting an object version. Normal retries remain enabled for
transient failures; the workflow also verifies remote file sizes afterward.

Pull requests that change the exporter or workflow run tests without deployment
secrets. Pushes to `develop` and `main` regenerate `maps.pmtiles` and
`organizations.json` when they change the workflow, exporter source, scripts
or package manifest.

| Branch    | GitHub environment | R2 bucket           | Public archive                                                      |
| --------- | ------------------ | ------------------- | ------------------------------------------------------------------- |
| `develop` | `development`      | `allmaps-files-dev` | [dev.files.allmaps.org](https://dev.files.allmaps.org/maps.pmtiles) |
| `main`    | `production`       | `allmaps-files`     | [files.allmaps.org](https://files.allmaps.org/maps.pmtiles)         |

Each environment restricts deployments to its branch and supplies its own
`DATABASE_URL`, `RCLONE_CONFIG_R2_ACCESS_KEY_ID`, `RCLONE_CONFIG_R2_SECRET_ACCESS_KEY`
and `RCLONE_CONFIG_R2_ENDPOINT`. Grant object read/write access only to the
corresponding bucket. Use the R2 S3 API endpoint for rclone. The workflow
selects the matching annotation and thumbnail URLs.

For manual runs select **Actions → Data export → Run workflow** and a branch.
On `develop` the workflow always publishes only PMTiles to the development
bucket. On `main` choose `full` (default) or `pmtiles`. The default `trial`
destination uses the production database and writes under
`r2:allmaps-files/github-actions-test`. Select `production` to publish publicly.

Schedules run only on `main` at **03:17 UTC** when the repository Actions
variable `DATA_EXPORT_SCHEDULE_ENABLED` is `true`. Monday publishes the full
export including organization downloads. Other days publish the archive and
`organizations.json`.
PMTiles runs regenerate both `maps-flattened.geojson` and `maps.ndjson` locally
and leave the weekly downloads in place.

Exports on the same branch run one at a time with a six-hour timeout.
The queue retains up to 100 pending runs so a push can wait behind a scheduled
Monday export without replacing it.
The workflow uploads after generation succeeds. `rclone copy` retains existing
files absent from the export. Uploads are per file, so readers may see a
mixture of versions during publishing.

## Environment profiles

Passing `dev`, `localhost`, or `production` loads the matching env file from the
repository root:

- `.env.dev` followed by `.env.dev.local`
- `.env.localhost` followed by `.env.localhost.local`
- `.env.production` followed by `.env.production.local`

Variables are merged in that order, with existing system environment variables
used as a fallback for variables not present in the env files.

## Output files

A full export writes the following files.

- `maps.json`
- `maps.ndjson`
- `maps.geojson`
- `maps.geojsonl`
- `maps-flattened.geojson`
- `annotations.json`
- `domains-counted.json`
- `organizations.json`
- `files.json`

For organizations with a `supporter` or `innovator` plan, the export also
writes organization-specific dumps to
`DATA_EXPORT_OUTPUT_DIR/organizations/<organizationSlug>/` with the same files
except `domains-counted.json` and `organizations.json`. Organization-specific
directories do not include PMTiles.

The PMTiles command builds one archive offline from `maps.ndjson` and
`maps-flattened.geojson`. The database export joins organizations by image
domain and writes `organizationId`, `organizationName` and `isPartner` to the
flattened GeoJSON. Regenerate both inputs together when upgrading from an
older export to include organization metadata.

### Explore archive

Both export modes write `organizations.json` alongside `maps.pmtiles`.
It lists every organization in name order with its ID, name, slug and plan,
including organizations without maps.

`maps.pmtiles` combines geographic vector tiles with a paged catalog. Set the
geographic source's **maximum zoom to 14**, even though the archive header
reports 16. Levels 15–16 use an Allmaps-specific addressing convention. These
records are for client-side queries, not geographic display.

- Levels 0–14 contain the six grouped `masks_*` layers and `small_map_masks`.
  The `small_maps` point layer stops at level 10. Heat cells preserve counts by
  year, organization and analysis status. Grouped points store `heatGrid`, the
  number of cells per tile axis. The initial grid has 64 cells per axis.
  When an oversized tile needs additional grouping, merged points record
  the coarsest grid that contributed to them. On grouped coverage polygons, `weight`
  counts all maps in the group. Missing weights mean one map.
  Each tile supplements grouped outlines with up to 64 missing heat polygons,
  favoring large footprints in sparsely covered areas. Points remain available
  when a polygon is missing. Explore blends from a point to its polygon as the
  shorter side grows from 4 to 9 screen pixels. The grouped layers remain
  available to other clients, including presentations.
- Level 15 contains `catalog_v2`. Each key is the PMTiles Hilbert tile ID of a
  map center at zoom `clamp(7 - floor(log2(span)), 0, 14)`, where span is the
  longer Web Mercator dimension in a 512 px world. Each map has a simplified,
  closed MVT line in the original cell's coordinates (extent 65536), its
  annotation URL, a detail page number and filter metadata. Use the JSON ring
  in `fallback` when present. A cell holds up to 512 records per tile. The
  first record of a split cell points to `parts` more consecutive keys from
  `start`, starting at 400000002. Decode these relative to the original cell.
  The separate `totals` tile at key 400000001 counts each latest footprint
  once, including undated maps.
- Level 16 contains `details` pages of up to 24 maps from the same cell,
  ordered by year and ID. Each record includes the original
  annotation URL, a full title if available, resource metadata and the
  unclipped exterior ring in `outline` as JSON with six decimal places.
  Meaningful IIIF canvas labels take precedence over manifest labels.

Read a catalog key `k` at level `z` with
`archive.getZxy(...tileIdToZxy(zxyToTileId(z, 0, 0) + k))`. The catalog is
independent of geographic tile thinning. A missing cell has no maps. Explore
filters and ranks the simplified footprints against the unobscured viewport.
Explore requires the current catalog and its detail and totals layers.
Publish the archive before deploying Explore. The map spreads outlines across
all matches. Sorting and scrolling the gallery
only change which details are needed. Hover and inspection can reveal outlines
omitted by the line spacing algorithm.

### Map metadata

Catalog detail records carry these properties.

- `hasAnalysisIssues` is true if the current analysis reports warnings or errors.
  It is false for a clean analysis and absent when no current result exists.
- `hasThumbnail` is true if the image has at least one current Allmaps thumbnail.
- `prominentColor` is the first masked color ranked by pixel share, as `#rrggbb`.
  It is omitted if there is no color.
- `organizationId` and `organizationName` identify the organization registered
  for the image service domain. Unknown domains omit both fields. A blank name
  leaves the ID and partner status intact. All registered organizations have an
  `organizationId` in the filter index, totals, footprints and heat layer.
- `imageMapCount` counts distinct georeferenced maps on the same IIIF image.
- `manifestMapCount` counts distinct georeferenced maps in the largest known
  IIIF manifest for the map. Zero means no known manifest. Counts include the
  map itself and are independent of viewport and filters.

The catalog index and detail pages store exact counts. Geographic tiles and
filter totals store the lower bound of each group (1 or 2 for an image and
0, 1, 2, 10, 50 or 100 for a manifest). Heat cells and shared outlines keep
the groups separate.

Detail records with a valid image size and resource mask include
`resourceMask`. Each vertex is two bytes in x, y order. Divide each coordinate
by the corresponding full image dimension, clamp to [0, 1], multiply by 255
and round to the nearest integer. Encode the bytes as unpadded base64url.
Explore hashes `resourceId` with `generateId` to request the 512 px WebP from
Allmaps and scales the mask to the returned bitmap for a local crop. If the
mask is missing, Explore shows the full thumbnail. Geographic layers
omit the mask.

The flattened download retains `modified`, `scale`, `tileBand`, `resourceType`
and `imageServiceDomain`. These fields are omitted from the vector tiles.

When a map ID appears more than once, the tile builders use its newest revision.
The NDJSON input must follow the export's descending modification order.
The exporter reads the NDJSON once and shares titles, resource masks, dimensions
and source counts through a temporary JSON file. Heat layers omit thumbnail
availability and prominent color.

At each tile zoom, outlines with matching years, analysis status, source groups
and organization IDs can share a representative when their Web Mercator
polygons have at least 90% intersection over union and their boundaries are
within three screen pixels (tested at vertices and edge midpoints in both
directions). Each outline keeps its representative’s annotation URL in `id`.
The numeric `mapCount` includes the representative. For groups, `otherMapIds`
lists the other short map IDs separated by commas. Membership
can change with zoom. The separate detail pages retain every member.

At zoom zero the Mercator world is 512 pixels wide. If the longest projected
dimension is `span` pixels, geographic outline tiles begin at
`floor(log2(16 / span))` and end at `ceil(log2(1024 / span))`, clamped to zooms
0–14. The six area-based source-layer names are retained for styling.
