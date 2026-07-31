CREATE TABLE IF NOT EXISTS "config_versions" (
	"version" text PRIMARY KEY NOT NULL,
	"weights_thresholds" jsonb NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "score_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"token_ca" text NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"conviction" double precision NOT NULL,
	"sub_scores" jsonb NOT NULL,
	"availability" jsonb NOT NULL,
	"completeness" jsonb NOT NULL,
	"gates" jsonb NOT NULL,
	"market_multiplier" double precision NOT NULL,
	"config_version" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tokens" ADD COLUMN "narrative_note" text;--> statement-breakpoint
ALTER TABLE "tokens" ADD COLUMN "narrative_score" double precision;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "score_history" ADD CONSTRAINT "score_history_token_ca_tokens_ca_fk" FOREIGN KEY ("token_ca") REFERENCES "public"."tokens"("ca") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "score_history" ADD CONSTRAINT "score_history_config_version_config_versions_version_fk" FOREIGN KEY ("config_version") REFERENCES "public"."config_versions"("version") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "score_history_token_ts_idx" ON "score_history" USING btree ("token_ca","ts");