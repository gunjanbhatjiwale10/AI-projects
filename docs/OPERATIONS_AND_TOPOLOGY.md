# Blocato® Arcade — Deployment Topology, Observability & Backup/Recovery Runbook (v2.0)

Covers **TR-012 (Deployment Topology)**, **TR-013 (Observability)**, **TR-014 (Backup & Recovery)**, and **Phase 6 Operational Hardening**.

---

## 1. Deployment Topology (`TR-012`)

Blocato® Arcade consists of three coordinated layers that **must** be deployed together:

1. **Static Web Frontend (`dist/`)**: Built via `bun run build` (Vite + React 19 + PWA Service Worker).
2. **Authoritative Express API Backend (`server.ts`)**: Runs on Node/Bun (`PORT=3000`), serving all `/api/*` endpoints:
   - Competitive sessions & mandatory seeded replay verification (`/api/sessions/start`, `/api/sessions/verify`, `/api/sessions/revive`)
   - Authoritative Gold Coin wallet & milestone rewards (`/api/wallet`, `/api/wallet/reward`)
   - Server-validated Progression, Achievements, Daily Missions & Cosmetic Shop (`/api/progression`, `/api/progression/achievements/claim`, `/api/progression/missions/claim`, `/api/shop/purchase`, `/api/shop/equip`)
   - Structured Health & Telemetry (`/api/health`, `/api/telemetry/event`, `/api/analytics/summary`)
   - Provider-independent Cricket Feed (`/api/cricket/*`)
3. **Firebase Project & Security Rules (`firestore.rules`)**:
   - **Current AI Studio Starter Tier Project**: `steam-tine-083d0` (database `ai-studio-blocatoarcade-07e1525d-b2c3-45b4-9fd3-c3a6e320f6dc`).
   - **Staging Isolation Requirement (Gate 0)**: Before public launch or physical-device beta testing, provision a dedicated **Staging** Firebase project and **Staging** Express API URL so test APKs (`com.blocato.arcade.staging`) and staging web builds never read or write production data.

### Static Host (Netlify / CDN) Proxy Requirement
If the frontend is deployed to a static host such as Netlify:
- Do **not** leave relative `/api/*` requests unhandled (returning `index.html` 200 or 404).
- Either configure `VITE_API_BASE_URL=https://api.staging.blocato.example` at build time, **or** configure a reverse-proxy rewrite rule in `netlify.toml` forwarding `/api/*` to the deployed Express backend service (`status = 200`, `force = true`), and add the frontend origin to `CORS_ALLOWED_ORIGINS` on the backend.

### Coordinated Release Order
1. Deploy and verify `firestore.rules` (using `bun run lint:rules` + Firebase Emulator rules suite).
2. Deploy Express API backend (`server.ts`) and verify `GET /api/health` returns `{ ok: true, version, environment, uptimeSec }`.
3. Deploy static web frontend (`dist/`) pointing to the verified API backend.
4. Smoke-test sign-in, session start, seeded replay verification, coin wallet credit, and leaderboard load.

---

## 2. Structured Observability & Privacy-Safe Telemetry (`TR-013`)

- **Health Check**: `GET /api/health` returns `{ ok, version, environment, uptimeSec, timestamp }` without exposing secrets or internal paths.
- **Allowlisted Telemetry**: `POST /api/telemetry/event` accepts only explicitly allowlisted event names (`game_started`, `game_completed`, `replay_verified`, `replay_rejected`, `revive_completed`, `revive_failed`, `milestone_credited`, `achievement_claimed`, `mission_claimed`, `cosmetic_purchased`, `pb_ghost_updated`, `client_error`, `api_error`) with optional validated `mode` and alphanumeric `code`. Zero PII, emails, tokens, or raw stack traces are logged.
- **Operational Summary**: `GET /api/analytics/summary` (authenticated) returns aggregated counters for monitoring replay rejection rate, revive failure rate, reward claims, and API error rates.

---

## 3. Durable Storage, Backup & Recovery (`TR-014`)

### Persistent State Stores
- **Competitive Sessions & Idempotency**: `SESSION_STORE_PATH` (default `./data/blocato-sessions.json` in single-node deployments; migrate to managed Redis/Firestore Admin on user-owned GCP before horizontal multi-instance scaling).
- **Authoritative Gold Coin Wallet & Append-Only Ledger**: `COIN_WALLET_STORE_PATH` (default `./data/blocato-coin-wallet.json`). Every balance change appends an immutable transaction entry; `verifyLedgerReconciliation(uid)` verifies `balance === sum(transactions)`.
- **Progression, Achievements, Daily Missions, Cosmetic Inventory & PB Ghosts**: `PROGRESSION_STORE_PATH` (default `./data/blocato-progression.json`).
- **Firestore**: User profiles (`/profiles/{uid}`), verified scores (`/scores/{scoreId}`), and private settings/preferences (`/users/{uid}/private/*`).

> **Important Production Note (`TR-004`)**: Never configure `SESSION_STORE_PATH`, `COIN_WALLET_STORE_PATH`, or `PROGRESSION_STORE_PATH` inside `/tmp` or ephemeral OS temp directories in production. Mount a persistent volume or migrate to managed shared storage (Cloud Firestore via Admin SDK on a user-owned GCP project, or managed PostgreSQL/Redis).

### Backup Schedule & Recovery Objectives (Target Baseline)
- **Automated Daily Snapshots**: Export Firestore collections (`profiles`, `scores`, `users`) and persistent backend store JSON/DB snapshots every 24 hours with 30-day retention in encrypted off-instance storage.
- **Target RPO (Recovery Point Objective)**: ≤ 24 hours (daily automated snapshots) for beta; ≤ 1 hour (point-in-time recovery) before public commercial launch.
- **Target RTO (Recovery Time Objective)**: ≤ 60 minutes to restore backend stores + redeploy last known-good commit.

### Restore & Rollback Runbook
1. **Identify Regression**: Check `GET /api/health` (`version`), `GET /api/analytics/summary` (`replay_rejected`, `revive_failed`, `api_error`), and structured security audit logs.
2. **Rollback Application**: Redeploy previous tagged git commit for both Express API and static frontend (`dist/`). If `firestore.rules` changed, revert `firestore.rules` from git and redeploy rules immediately.
3. **Restore Data Snapshot** (if corruption occurred):
   - Stop Express API writes (maintenance mode).
   - Restore `blocato-coin-wallet.json`, `blocato-progression.json`, and `blocato-sessions.json` from latest verified backup.
   - Run ledger reconciliation check across wallets (`verifyLedgerReconciliation`).
   - Restart Express API and verify `GET /api/health`.
4. **Post-Incident Audit**: Record incident timeline, root cause, affected commits, and rollback verification in `docs/BUILD_CHANGELOG.md`.
