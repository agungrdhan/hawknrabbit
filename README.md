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

## Tests

```bash
npm test                    # unit (no DB needed)
npm run test:integration    # needs Postgres up + migrated
npm run typecheck && npm run typecheck:web
```

Docs: `docs/superpowers/specs/` (architecture + M1 design), `docs/superpowers/plans/` (implementation plans).
