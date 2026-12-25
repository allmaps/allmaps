#!/usr/bin/env bash

set -euo pipefail

OUTPUT_DIR="${DATA_EXPORT_OUTPUT_DIR:-./data}"
INPUT_PATH="$OUTPUT_DIR/maps-flattened.geojson"
OUTPUT_PATH="$OUTPUT_DIR/maps.pmtiles"

if ! command -v tippecanoe >/dev/null 2>&1; then
  echo "tippecanoe is required to create $OUTPUT_PATH" >&2
  exit 1
fi

for input in "$INPUT_PATH" "$OUTPUT_DIR/maps.ndjson"; do
  if [[ ! -s "$input" ]]; then
    echo "Missing or empty input file: $input" >&2
    echo "Run pnpm --filter @allmaps/data-export run export first." >&2
    exit 1
  fi
done

# Keep the current archive available until its replacement is complete.
build_dir=$(mktemp -d "$OUTPUT_DIR/.footprints.XXXXXX")
trap 'rm -rf -- "$build_dir"' EXIT

src_dir="$(dirname "${BASH_SOURCE[0]}")/../src"
node "$src_dir/tile-data.ts" "$OUTPUT_DIR/maps.ndjson" "$build_dir/tile-data.json"
node "$src_dir/group-footprints.ts" "$INPUT_PATH" \
  "$build_dir/tile-data.json" | \
  tippecanoe \
  -z14 \
  --simplify-only-low-zooms \
  --full-detail=18 \
  --visvalingam \
  --drop-densest-as-needed \
  --projection=EPSG:4326 \
  -y id \
  -y mapCount \
  -y otherMapIds \
  -y organizationId \
  -y area \
  -y hasAnalysisIssues \
  -y imageMapCount \
  -y manifestMapCount \
  -y year \
  -o "$build_dir/maps.pmtiles"

bash "$(dirname "${BASH_SOURCE[0]}")/pmtiles-heat.sh" "$build_dir"
node "$src_dir/catalog.ts" "$INPUT_PATH" "$build_dir/tile-data.json" "$build_dir/heat.mbtiles"
# Preserve all catalog pages, even in dense areas.
tile-join -pk -o "$build_dir/combined.pmtiles" \
  "$build_dir/maps.pmtiles" "$build_dir/heat.mbtiles"
mv -f -- "$build_dir/combined.pmtiles" "$OUTPUT_PATH"
