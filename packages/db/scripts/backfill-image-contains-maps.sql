-- Run after the schema migration commits and all Live writers are updated.
-- Safe to repeat: preserve classifications already projected by Live.
UPDATE "iiif"."images"
SET "contains_maps" = true
WHERE "contains_maps" IS NULL
  AND EXISTS (
    SELECT 1 FROM "maps"
    WHERE "maps"."image_id" = "iiif"."images"."id"
      AND "maps"."latest" = true
  );
