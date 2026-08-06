# hawknrabbit — meme coin research scanner

Solana-first research scanner: discovery → snapshots → hard safety gates → conviction scoring → dashboard. Research signals, not financial advice.

## Features

- Discovery → snapshotting → hard safety gates (LP lock, mint/freeze authority, honeypot, bundled/sniper supply) → 0–100 conviction score across the 7-stage research framework.
- Wallet tracking with convergence / momentum / safety-break alerts, delivered to Telegram.
- Accumulation detection (holder growth + smart-wallet inflow while price stays flat), surfaced as a status pill on each token.
- `Accum ≥` filter (server-side — flagged tokens surface even outside the top-200 window).
- History charts from own DB: divergence hero (price vs holders vs smart inflow), conviction, liquidity/volume — 24h/7d/14d.
- 24h price sparklines per row.
- Always-on Quality view: 10 GMGN/market criteria (two-tier: market strict, GMGN lenient-until-checked), 🚩 fresh/bundled ratio flags, avg-buy column.
- Post-Dump scanner tab: 15-criterion bottom-fishing screen (ATH drawdown band, dev/snipers/rug intel, higher-low + MA20/50 structure from own history).
- Zone-watch rows (in-band, no structure yet) show greyed with a "no floor yet" tag instead of hiding.
- Post-Dump tab defaults Safety to "All" on switch-in (its own 15 criteria are the safety lens, not the generic gates) and resets to "Not failed" on switch-out.
- Lifetime ATH column ($ATH + drawdown pill, emerald in the 80–85% post-dump zone) — Birdeye once-ever backfill + monotonic high-water.
- Watchlist: one-click ★ with price baseline, /watchlist page with since-★ multiple (7.2x pills).

### M3 — accum filter + history charts

The dashboard, series API, and per-row sparklines all read from the scanner's own snapshot history (never a third-party chart embed) — see `docs/superpowers/specs/2026-08-01-m3-accum-filter-charts-design.md`. The sparkline bucket count is a deliberate knob: `sparklines(cas, hours, buckets)` in `packages/core/src/queries/series.ts` defaults to 30 buckets; if the dashboard's 20s poll grows a server-side p95 past ~500ms, drop it to 15 — that's the documented first remedy before touching anything else in the poll path.

### M3.5 — quality criteria (GMGN)

GMGN's per-token stats API is unofficial (no public docs, no auth) — the adapter wraps every call with a circuit breaker (5 consecutive failures trips a 30-minute cooldown) so a GMGN outage degrades gracefully instead of hammering a dead endpoint. Tokens rotate through GMGN fetches at ~20 tokens per 10 minutes, so full-universe coverage takes ~19h at the current ~2.3k-token universe (grows with it); the quality verdict is "unchecked" (not "failed") for any criterion GMGN hasn't sampled yet. Thresholds live in config v4 (`packages/core/src/scoring/config.ts`, `QualityConfig`). If Cloudflare blocks the scraper, expect `?` badges across the GMGN-sourced criteria and `gmgn-stats` warn-level logs — that's the expected degraded state, not an outage.

**Whole-branch fix wave (2026-08-02) — field-mapping confidence:** the adapter's parser (`packages/core/src/adapters/gmgn.ts`) now tries multiple researched candidate field names per stat (see the file's capture-status comment), but fresh/bundled wallet counts specifically may live on a different GMGN endpoint entirely (`token_wallet_tags_stat`, not `token_stat`) — this is unverified because every GMGN endpoint 403'd during research (2026-08-02, see task-1-report.md). Those two criteria may legitimately stay unchecked (perpetual `?`) even after GMGN unblocks, until someone confirms the right endpoint against a live response.

### M4 — post-dump entity screen

The post-dump detector (`apps/workers/src/jobs/postDumpDetector.ts`) runs a pre-filtered cycle of up to 100 tokens every 10 minutes (config v5, `PostDumpConfig.detector`): candidates need a snapshot in the last 48h, current liquidity above the config floor, and a historical mcap that's at least reached half the ATH-mcap threshold — ordered oldest-checked-first (`postDumpTargets` in `packages/core/src/queries/postdump.ts`) so the whole eligible set cycles through, not just the newest listings. Each pass evaluates the pure `evaluatePostDump` (`packages/core/src/scoring/postdump.ts`) against 15 criteria and persists one row per token via `insertPostDumpCheck`.

`athRef` — the reference ATH mcap used for the ATH and drawdown criteria — falls back in a fixed order: GMGN's own `athMcap` stat first (`source: 'gmgn'`), then this token's own observed mcap high-water mark (`source: 'observed'`) if GMGN has no ATH data, else `null` (both `ath` and `drawdown` render unchecked). The observed value is `GREATEST(tokens.ath_mcap_observed, max(token_snapshots.mcap))` — a monotonic high-water column (migration 0011) that survives the 14d snapshot-retention sweep, GREATEST'd with a full-retention scan in case the column hasn't caught up yet. Before every tracked token has had time to backfill the high-water column, treat "observed" as "at least a ≤14d observed high," not an unconditional true ATH. The token-detail checklist surfaces which source won so a "pass" backed by a thin observed-history ATH reads differently from one backed by GMGN's.

Like the M3.5 quality criteria, the nine GMGN-sourced post-dump criteria (top10, dev, insiders, snipers, rug, phishing, bundler, fees, holders) render **unchecked, not failed,** whenever GMGN hasn't sampled that token yet or is in its outage cooldown — a `?` here is missing data, not a red flag.

The higher-low and MA20/50 structure criteria are honest about their input: "closes" are hourly-bucketed price averages from the scanner's own snapshot history (`packages/core/src/scoring/priceStructure.ts`), not real OHLC candle closes from an exchange — a reasonable proxy at this snapshot cadence, but not exchange-grade technical analysis. Both need at least `minPricePoints` (12) hourly buckets before they'll evaluate; below that they stay unchecked rather than guessing off a short series. Hourly buckets skip gap hours (no snapshot that hour), so the criteria windows are sample-counted, not strict wall-clock — the checklist's detail strings show the real elapsed span for the window actually evaluated.

**Whole-branch fix wave (2026-08-04):** `higherLow` is a "mostly rising lows" *share* threshold (`higherLowSharePct`, default 60%) rather than an all-minima-strictly-rising veto — the strict check passed 0/36 live tokens; price is dynamic, and a single dip in an otherwise-rising minima sequence shouldn't zero out the whole criterion. The Post-Dump tab is now an uncapped candidate list (any `pass` or `unchecked` verdict, sorted pass-first) mirroring the Accum tab's rationale, rather than a filter over the top-200-by-conviction window that could hide low-conviction post-dump candidates entirely.

### M4.1 — lifetime ATH column + backfill

`apps/workers/src/jobs/athBackfill.ts` runs once per hour (gated on `birdeye.enabled`), capped at 20 tokens/cycle with a 1.1s pace between calls, against `athBackfillTargets` (active-universe tokens above the post-dump liquidity floor, liquidity-DESC, never-backfilled first) — at that budget the active universe cycles through in hours, not minutes, so a freshly-listed token's `$ATH` column may read `—` for a while. Each target is a **once-ever** attempt: Birdeye's full price history (from a fixed `HISTORY_FROM_UNIX` floor of 2020-01-01) is fetched exactly once, and the token is stamped via `markAthBackfillAttempt` regardless of whether history came back empty — only a transport error (rate limit, network) leaves it unstamped for retry next cycle. The observed ATH mcap is derived as `maxHistoricalPrice * (currentMcap / currentPriceUsd)` — i.e. today's implied circulating supply projected back across history. This assumes **constant supply** over the token's lifetime; a token that burned or minted supply after its price peak will get a distorted ATH mcap under this derivation. The result is GREATEST'd into `tokens.ath_mcap_observed`, a monotonic high-water column that only ever rises (see the M4 section above for how live snapshots also feed it).

The dashboard's ATH column (`apps/web/src/components/AthCell.tsx`) renders `$ATH` next to a drawdown pill: emerald `↓80%`–`↓85%` (inclusive) mirrors the post-dump zone band, red outside it, neutral `≈ATH` within 5% of the high, and `—` when either side is unknown. The 80–85% band is a client-side copy of the active config's threshold (v6) — a server-side config change to that band must be mirrored here manually, same tradeoff as the post-dump checklist's static labels.

### M5 — watchlist + since-★ multiple

Starring a row (★ toggle, dashboard rows or `/watchlist`) captures a price baseline atomically: `watchlisted_at = now()` and `watch_price_usd` = the price at star time when the latest snapshot is fresh (≤15 minutes old), else `null` — a stale snapshot (up to 48h old) would otherwise freeze a wrong entry price; when starring lands on a stale/missing snapshot, the baseline instead fills in from the first fresh snapshot that arrives after starring. Unstarring clears both fields; re-starring always starts a fresh baseline, there is no history of prior stars. `/watchlist` (`GET /api/watchlist`) lists every starred token uncapped by conviction — starring is the strongest signal there is, it must never fall out of view — with the same enrichment (quality, sparklines) as the main dashboard. The Since-★ pill (`sinceStarPill` in `apps/web/src/components/SinceStar.tsx`) is a pure price multiple (`current / baseline`): emerald ≥1.5x, red <0.9x, neutral in between, rounding to a whole number at ≥10x (e.g. `7.2x`, `12x`). Toggling the star on an unknown CA 404s (`{ error: 'unknown token' }`) instead of silently no-op-ing.

**Whole-branch fix wave (2026-08-06):** a starred-but-dead token (delisted/rugged, no snapshot in 48h) will never earn a fresh baseline fill and will also squat `activeRefreshSet`'s head forever purely by being starred — unstar dead tokens you no longer expect to move, both to let the refresh head rotate to live tokens and because a `—` baseline on a dead token stays `—` forever.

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
