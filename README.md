# hawknrabbit — meme coin research scanner

Solana-first research scanner: discovery → snapshots → hard safety gates → conviction scoring → dashboard. Research signals, not financial advice.

## Quickstart

```bash
npm install
cp .env.example .env        # fill in HELIUS_API_KEY, APP_PASSWORD, SESSION_SECRET
npm run db:up               # Postgres 16 via docker compose (host port 5433)
npm run db:migrate          # apply schema
npm run db:seed             # seed scoring config v1 (orchestrator also does this at startup)
DISCOVERY_SEED_CAS=<mint1>,<mint2> npm run orchestrator   # discovery 90s / enrichment 10m / scoring 2m
npm run dev:web             # dashboard at http://localhost:3000 (login with APP_PASSWORD)
```

### Birdeye (holder counts)

Optional: set `BIRDEYE_API_KEY` in `.env` (free tier signup at
https://birdeye.so) to enable the holder-count sampler used for accumulation
detection. Without it the adapter stays dormant (feature just doesn't run —
no errors). At the default sampler settings (15 calls/cycle, 60min cycle)
this uses ~360 calls/day (~10.8k calls/month). Birdeye's free tier is a
MONTHLY compute-unit (CU) allowance plus a 1 req/s rate limit, not a daily
call budget, and `token_overview` (the endpoint the sampler uses) costs more
than 1 CU per call — verify ~10.8k calls/month against your plan's actual
monthly CU allowance rather than assuming it fits. If you exhaust your CU
budget, calls start failing with `birdeye HTTP 429`, which shows up as the
first-error reason in the holder-sampler's per-cycle warning log.

## Tests

```bash
npm test                    # unit (no DB needed)
npm run test:integration    # needs Postgres up + migrated
npm run typecheck && npm run typecheck:web
```

Docs: `docs/superpowers/specs/` (architecture + M1 design), `docs/superpowers/plans/` (implementation plans).

## Telegram alerts (2-minute setup)

The orchestrator's alert tier (convergence / momentum / safety-break) always
records alerts in the DB; Telegram delivery is optional and just needs two
env vars.

1. Message **@BotFather** on Telegram, send `/newbot`, follow the prompts —
   it gives you a bot token (`123456:ABC-...`).
2. Open a chat with your new bot and send it any message (e.g. `hi`) — bots
   can't message you first, so this step is required once.
3. Fetch your chat id:
   ```bash
   curl https://api.telegram.org/bot<TOKEN>/getUpdates
   ```
   Look for `"chat":{"id":<NUMBER>, ...}` in the response.
4. Put both values in `.env`:
   ```
   TELEGRAM_BOT_TOKEN=<TOKEN>
   TELEGRAM_CHAT_ID=<NUMBER>
   ```
5. Set `APP_BASE_URL` in `.env` so the "open" link in each Telegram alert
   actually resolves on your phone — the default (`http://localhost:3000`)
   only works from the dev machine itself. Use a LAN IP (e.g.
   `http://192.168.1.23:3000`) if your phone is on the same network, or a
   tunnel host (ngrok, Cloudflare Tunnel, Tailscale Funnel, etc.) otherwise:
   ```
   APP_BASE_URL=http://192.168.1.23:3000
   ```
6. Restart the orchestrator. The next alert tier run (every 2 minutes) will
   push new alerts to your phone.
