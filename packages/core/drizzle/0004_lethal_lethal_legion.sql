CREATE TABLE IF NOT EXISTS "alerts" (
	"id" serial PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"token_ca" text NOT NULL,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"payload" jsonb NOT NULL,
	"acknowledged" boolean DEFAULT false NOT NULL,
	"dedup_key" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "wallet_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"wallet" text NOT NULL,
	"token_ca" text NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"side" text NOT NULL,
	"sol_amount" double precision NOT NULL,
	"token_amount" double precision NOT NULL,
	"tx_sig" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "wallets" (
	"address" text PRIMARY KEY NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_processed_sig" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "wallet_events" ADD CONSTRAINT "wallet_events_wallet_wallets_address_fk" FOREIGN KEY ("wallet") REFERENCES "public"."wallets"("address") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "alerts_dedup_idx" ON "alerts" USING btree ("dedup_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "alerts_ts_idx" ON "alerts" USING btree ("ts");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "wallet_events_sig_idx" ON "wallet_events" USING btree ("tx_sig");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wallet_events_token_ts_idx" ON "wallet_events" USING btree ("token_ca","ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wallet_events_wallet_ts_idx" ON "wallet_events" USING btree ("wallet","ts");