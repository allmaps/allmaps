CREATE TABLE "map_derived_metadata" (
	"image_id" text,
	"map_id" text,
	"kind" text,
	"input_checksum" text NOT NULL,
	"processor_version" integer NOT NULL,
	"computed_at" timestamp with time zone,
	"value" jsonb,
	CONSTRAINT "map_derived_metadata_pkey" PRIMARY KEY("image_id","map_id","kind")
);
--> statement-breakpoint
ALTER TABLE "map_derived_metadata" ADD CONSTRAINT "map_derived_metadata_image_id_images_id_fkey" FOREIGN KEY ("image_id") REFERENCES "iiif"."images"("id") ON DELETE CASCADE;