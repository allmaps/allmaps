# @allmaps/data-export

Exports public Allmaps data dumps directly from the database.

This tool uses a streaming database cursor and reuses the same conversion
functions as the API:

- `fromDbRow()` from `@allmaps/api-shared`
- `generateFeature()` from `@allmaps/api-shared`
- `generateAnnotation()` from `@allmaps/annotation`

The full export uses the API’s Drizzle expressions for the year, thumbnail
metadata, analysis summary and prominent colors. The API and streaming query
share a `DbRow` type. These fields must be selected but can be null. The
serializer omits unavailable metadata from `_allmaps` just as the API does.

The global and organization downloads include these fields in `maps.json`,
`maps.ndjson`, `maps.geojson` and `maps.geojsonl`. The flattened GeoJSON,
Georeference Annotations and PMTiles retain their existing formats.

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

The workflow uses these secrets in the GitHub `production` environment:

- `DATABASE_URL` (shared with the API release workflow)
- `RCLONE_CONFIG_R2_ACCESS_KEY_ID`
- `RCLONE_CONFIG_R2_SECRET_ACCESS_KEY`
- `RCLONE_CONFIG_R2_ENDPOINT`

Give the R2 credentials read/write access to the `allmaps-files` bucket. The
endpoint is the existing R2 S3 API endpoint, not `files.allmaps.org`.

The scheduled job runs at **03:17 UTC** with two modes.

- **Monday** runs `full`, publishing all downloads, organization exports and
  `maps.pmtiles` from one database pass.
- **Tuesday through Sunday** run `pmtiles`. This query skips the image,
  organization, canvas and manifest joins. It generates a fresh local
  `maps-flattened.geojson` for Tippecanoe. Only `maps.pmtiles` is uploaded and
  verified, so Explore updates daily while the downloads stay on Monday’s snapshot.

For manual runs, select **Actions → Data export → Run workflow** on `main`.
Choose the mode (`full` by default) and destination.

- `trial` (default) uploads to `r2:allmaps-files/github-actions-test`.
- `production` uploads to `r2:allmaps-files`, updating the public downloads.

Both trial modes read the production database. Trial uploads stay under the
test prefix. Remove that prefix from R2 when finished.
Uploads use `rclone copy`, retaining existing files that are absent from a run.
The job uploads only after the export and PMTiles generation both succeed.
Uploads are per file, so readers may see a mixture of versions during publishing.

Set the **repository Actions variable** `DATA_EXPORT_SCHEDULE_ENABLED` to `true`
after a successful trial to enable both schedules.
Set it to `false` to pause scheduled exports; manual runs remain available.
The workflow must be on the default branch (`main`) for GitHub to schedule it.
The production environment permits only `main`. Runs share a concurrency group,
so GitHub does not run two exports simultaneously or cancel an active export.
The job has a six-hour timeout. GitHub may delay or drop scheduled runs, and may
disable schedules after 60 days without repository activity.

The workflow supplies environment variables directly and invokes `export`
without a profile, so repository env files cannot override the Actions secrets.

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
- `files.json`

For organizations with a `supporter` or `innovator` plan, the export also
writes organization-specific dumps to
`DATA_EXPORT_OUTPUT_DIR/organizations/<organizationSlug>/` with the same files
except `domains-counted.json`. Organization-specific directories do not include
PMTiles.

The PMTiles command reads `maps-flattened.geojson` and writes:

- `maps.pmtiles`

`maps.pmtiles` contains one vector source layer per map area band. Area is in
square meters. The zoom ranges keep each band available for Explore's visual
fade window. City and local-scale maps are kept through z14 so they can be
overzoomed when Explore is zoomed further in:

| Source layer      |                                   Area | Tile zooms |
| ----------------- | -------------------------------------: | ---------: |
| `masks_global`    |                `>= 10,000,000,000,000` |        0-6 |
| `masks_continent` | `1,000,000,000,000-10,000,000,000,000` |        2-8 |
| `masks_country`   |     `10,000,000,000-1,000,000,000,000` |       4-10 |
| `masks_region`    |           `100,000,000-10,000,000,000` |       6-12 |
| `masks_city`      |                `1,000,000-100,000,000` |       8-14 |
| `masks_local`     |                          `< 1,000,000` |      10-14 |
