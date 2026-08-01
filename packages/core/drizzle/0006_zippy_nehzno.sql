CREATE TABLE IF NOT EXISTS "accumulation_checks" (
	"id" serial PRIMARY KEY NOT NULL,
	"token_ca" text NOT NULL,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"conditions" jsonb NOT NULL,
	"red_flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"window_h" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "holder_samples" (
	"id" serial PRIMARY KEY NOT NULL,
	"token_ca" text NOT NULL,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"holders" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "token_snapshots" ADD COLUMN "buys_24h" integer;--> statement-breakpoint
ALTER TABLE "token_snapshots" ADD COLUMN "sells_24h" integer;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "accum_token_ts_idx" ON "accumulation_checks" USING btree ("token_ca","ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "holder_samples_token_ts_idx" ON "holder_samples" USING btree ("token_ca","ts");