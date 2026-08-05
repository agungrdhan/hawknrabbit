CREATE TABLE IF NOT EXISTS "post_dump_checks" (
	"id" serial PRIMARY KEY NOT NULL,
	"token_ca" text NOT NULL,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"criteria" jsonb NOT NULL,
	"ath_ref" jsonb,
	"window_h" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wallet_stats" ADD COLUMN "dev_pct" double precision;--> statement-breakpoint
ALTER TABLE "wallet_stats" ADD COLUMN "snipers_pct" double precision;--> statement-breakpoint
ALTER TABLE "wallet_stats" ADD COLUMN "rug_pct" double precision;--> statement-breakpoint
ALTER TABLE "wallet_stats" ADD COLUMN "total_fees_sol" double precision;--> statement-breakpoint
ALTER TABLE "wallet_stats" ADD COLUMN "ath_mcap" double precision;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "post_dump_token_ts_idx" ON "post_dump_checks" USING btree ("token_ca","ts");