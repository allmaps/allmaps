#!/usr/bin/env bash
set -euo pipefail

output_dir="${DATA_EXPORT_OUTPUT_DIR:-./data}"
archive_dir="$1"
temp_dir="$(mktemp -d "$output_dir/.heat.XXXXXX")"
trap 'rm -rf "$temp_dir"' EXIT

# Split the generated layers before Tippecanoe applies any density-based thinning.
node ./src/heat-features.ts "$output_dir/maps-flattened.geojson" "$archive_dir/tile-data.json" | \
  awk -v points="$temp_dir/points.geojsonl" '/"layer":"small_maps"/ { print > points; next } { print }' > "$temp_dir/masks.geojsonl"
# A collection of tiny sheets can have only points. Tippecanoe rejects empty input.
if [[ -s "$temp_dir/masks.geojsonl" ]]; then
  tippecanoe \
    --maximum-tile-bytes=395000 -r1 -z14 --full-detail=14 --low-detail=14 \
    --no-tiny-polygon-reduction --drop-densest-as-needed \
    -o "$temp_dir/masks.mbtiles" "$temp_dir/masks.geojsonl"
fi
# Aggregated cells already have explicit zoom ranges. Keep all points here;
# the merge applies the point budget independently to each populated tile.
if [[ -s "$temp_dir/points.geojsonl" ]]; then
  tippecanoe -B0 -r1 -z10 --no-tile-size-limit --no-feature-limit \
    -o "$temp_dir/points.mbtiles" "$temp_dir/points.geojsonl"
fi
tile-join -o "$temp_dir/detail.mbtiles" "$archive_dir/maps.pmtiles"
node ./src/merge-heat-masks.ts "$archive_dir/tile-data.json" \
  "$temp_dir/masks.mbtiles" "$temp_dir/detail.mbtiles" "$temp_dir/merged.mbtiles" "$temp_dir/points.mbtiles"
mv "$temp_dir/merged.mbtiles" "$archive_dir/heat.mbtiles"
