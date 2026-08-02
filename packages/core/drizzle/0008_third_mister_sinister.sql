CREATE TABLE IF NOT EXISTS "wallet_stats" (
	"id" serial PRIMARY KEY NOT NULL,
	"token_ca" text NOT NULL,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"top_holders_pct" double precision,
	"bundler_pct" double precision,
	"phishing_pct" double precision,
	"insiders_pct" double precision,
	"holders" integer,
	"fresh_wallets" integer,
	"bundled_wallets" integer
);
--> statement-breakpoint
ALTER TABLE "tokens" ADD COLUMN "last_gmgn_attempt_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wallet_stats_token_ts_idx" ON "wallet_stats" USING btree ("token_ca","ts");