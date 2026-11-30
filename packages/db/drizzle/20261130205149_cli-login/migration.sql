CREATE TABLE "device_codes" (
	"id" text PRIMARY KEY,
	"device_code" text NOT NULL UNIQUE,
	"user_code" text NOT NULL UNIQUE,
	"user_id" text,
	"expires_at" timestamp NOT NULL,
	"status" text NOT NULL,
	"last_polled_at" timestamp,
	"polling_interval" integer,
	"client_id" text,
	"scope" text
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "cli_expires_at" timestamp;--> statement-breakpoint
CREATE INDEX "device_codes_expires_at_idx" ON "device_codes" ("expires_at");--> statement-breakpoint
ALTER TABLE "device_codes" ADD CONSTRAINT "device_codes_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_cli_expiry" CHECK ("cli_expires_at" IS NULL OR "expires_at" <= "cli_expires_at");