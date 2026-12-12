-- Drizzle runs migrations in a transaction. Index creation blocks writes to maps until commit.
CREATE INDEX "maps_created_at_image_id_idx" ON "maps" ("created_at","image_id");
