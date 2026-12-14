-- Drizzle runs migrations in a transaction. Index creation blocks writes to maps until commit.
CREATE INDEX "maps_latest_id_idx" ON "maps" ("id") WHERE "latest" = true;
