#!/usr/bin/env bash

set -euo pipefail

OUTPUT_DIR="${DATA_EXPORT_OUTPUT_DIR:-./data}"
R2_DESTINATION="${DATA_EXPORT_R2_DESTINATION:-r2:allmaps-files}"

if [[ "$R2_DESTINATION" == http://* || "$R2_DESTINATION" == https://* ]]; then
  echo "DATA_EXPORT_R2_DESTINATION must be an rclone destination like r2:allmaps-files, not an endpoint URL." >&2
  echo "Put the Cloudflare R2 endpoint URL in RCLONE_CONFIG_R2_ENDPOINT instead." >&2
  exit 1
fi

options=(--config=./config/rclone.conf)
case "${DATA_EXPORT_MODE:-full}" in
  full)
    # Keep retired files out of uploads when the output directory is reused.
    options+=(--exclude /partner-domains.json --exclude /maps-bounds.pmtiles --exclude /maps-filter.json.gz)
    ;;
  pmtiles)
    test -s "$OUTPUT_DIR/maps.pmtiles"
    test -s "$OUTPUT_DIR/organizations.json"
    options+=(--include /maps.pmtiles --include /organizations.json)
    ;;
  *)
    echo "Unknown export mode: $DATA_EXPORT_MODE" >&2
    exit 1
    ;;
esac

rclone "${options[@]}" copy "$OUTPUT_DIR" "$R2_DESTINATION"
rclone "${options[@]}" check "$OUTPUT_DIR" "$R2_DESTINATION" --one-way --size-only
