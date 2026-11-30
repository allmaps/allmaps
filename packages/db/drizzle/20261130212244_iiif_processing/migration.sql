CREATE TABLE "iiif"."derived_metadata" (
	"manifest_id" text,
	"canvas_id" text,
	"image_id" text,
	"kind" text NOT NULL,
	"value" jsonb,
	"details" jsonb,
	"source_checksum" text NOT NULL,
	"processor_version" integer NOT NULL,
	"computed_at" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "derived_metadata_target" CHECK (("manifest_id" IS NOT NULL AND "image_id" IS NULL)
          OR ("manifest_id" IS NULL AND "canvas_id" IS NULL AND "image_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "iiif"."images" ADD COLUMN "thumbnail_updated_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "derived_metadata_manifest_kind" ON "iiif"."derived_metadata" ("manifest_id","kind") WHERE "manifest_id" IS NOT NULL AND "canvas_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "derived_metadata_canvas_kind" ON "iiif"."derived_metadata" ("manifest_id","canvas_id","kind") WHERE "canvas_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "derived_metadata_image_kind" ON "iiif"."derived_metadata" ("image_id","kind") WHERE "image_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "derived_metadata_year_idx" ON "iiif"."derived_metadata" ("value") WHERE "kind" = 'year';--> statement-breakpoint
ALTER TABLE "iiif"."derived_metadata" ADD CONSTRAINT "derived_metadata_manifest_id_manifests_id_fkey" FOREIGN KEY ("manifest_id") REFERENCES "iiif"."manifests"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "iiif"."derived_metadata" ADD CONSTRAINT "derived_metadata_image_id_images_id_fkey" FOREIGN KEY ("image_id") REFERENCES "iiif"."images"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "iiif"."derived_metadata" ADD CONSTRAINT "derived_metadata_N0Oa3YemMlsz_fkey" FOREIGN KEY ("manifest_id","canvas_id") REFERENCES "iiif"."manifests_canvases"("manifest_id","canvas_id") ON DELETE CASCADE;