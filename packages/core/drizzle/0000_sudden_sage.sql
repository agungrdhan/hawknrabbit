CREATE TABLE IF NOT EXISTS "job_state" (
	"job_name" text PRIMARY KEY NOT NULL,
	"last_run_at" timestamp with time zone,
	"next_run_at" timestamp with time zone,
	"cursor" text,
	"bucket_tokens" double precision DEFAULT 0 NOT NULL,
	"bucket_refilled_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "raw_responses" (
	"id" serial PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"endpoint" text NOT NULL,
	"token_ca" text,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"body" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "safety_checks" (
	"id" serial PRIMARY KEY NOT NULL,
	"token_ca" text NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"lp_locked_or_burned" text NOT NULL,
	"mint_revoked" text NOT NULL,
	"freeze_revoked" text NOT NULL,
	"honeypot" text NOT NULL,
	"supply_concentration" text NOT NULL,
	"top10_holder_pct" double precision,
	"passed" boolean NOT NULL,
	"fail_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "token_snapshots" (
	"id" serial PRIMARY KEY NOT NULL,
	"token_ca" text NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"price_usd" double precision,
	"mcap" double precision,
	"liquidity_usd" double precision,
	"volume_24h" double precision,
	"holder_count" integer,
	"source" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tokens" (
	"ca" text PRIMARY KEY NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"symbol" text DEFAULT '' NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"pair_created_at" timestamp with time zone,
	"watchlist" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "safety_checks" ADD CONSTRAINT "safety_checks_token_ca_tokens_ca_fk" FOREIGN KEY ("token_ca") REFERENCES "public"."tokens"("ca") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "token_snapshots" ADD CONSTRAINT "token_snapshots_token_ca_tokens_ca_fk" FOREIGN KEY ("token_ca") REFERENCES "public"."tokens"("ca") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "raw_ts_idx" ON "raw_responses" USING btree ("ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "safety_token_ts_idx" ON "safety_checks" USING btree ("token_ca","ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "snapshots_token_ts_idx" ON "token_snapshots" USING btree ("token_ca","ts");