ALTER TABLE "iiif"."images" ADD COLUMN "contains_maps" boolean;
--> statement-breakpoint
UPDATE "iiif"."images"
SET "contains_maps" = true
WHERE "contains_maps" IS NULL
  AND EXISTS (
    SELECT 1 FROM "maps"
    WHERE "maps"."image_id" = "iiif"."images"."id"
      AND "maps"."latest" = true
  );
