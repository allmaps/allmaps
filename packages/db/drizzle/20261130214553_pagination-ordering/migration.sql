ALTER TABLE "organizations" ADD CONSTRAINT "organizations_name_length" CHECK (char_length("name") <= 255);--> statement-breakpoint
DROP INDEX "maps_latest_georeferenced_updated_at_idx";--> statement-breakpoint
CREATE INDEX "maps_latest_georeferenced_updated_at_idx" ON "maps" ("updated_at" DESC,"id" DESC,"image_id" DESC,"checksum" DESC,"version" DESC) WHERE "latest" = true AND "geo_mask" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "organizations_name_id_idx" ON "organizations" ("name","id");--> statement-breakpoint
CREATE INDEX "users_created_at_id_idx" ON "users" ("created_at","id") WHERE "is_anonymous" = false;