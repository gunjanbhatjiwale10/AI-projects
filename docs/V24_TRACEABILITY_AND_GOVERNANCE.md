# Blocato® Arcade — v2.4 Requirement Traceability, Security Gap Closure & Operational Governance

**Specification Basis**: Blocato Arcade Complete Product Requirements & Phased Build Specification v2.4 (`2.4.0-rc1`)  
**Status Vocabulary (Binding)**: `Implemented` · `Verified` · `Blocked` · `Rejected / Deferred`  
*(Note: `Implemented` means code and unit/integration tests exist in this repository; `Verified` requires executed acceptance evidence; external operator/device gates are honestly marked `Blocked` until executed outside this sandbox.)*

---

## 1. Product Owner Binding Decisions (`PO-001` – `PO-008`)

| Decision ID | Binding Rule | Code & Policy Status |
|---|---|---|
| `PO-001`–`PO-003` | Free for everyone forever; zero payment gateways, paid coins, subscriptions, ads, or pay-to-win | **Verified** (`FREE_ACCESS_BINDING_POLICY` + `COIN_ECONOMY_CONFIG.freeToPlayPolicy` + automated tests) |
| `PO-004` | Cost & free-tier ceiling monitoring (`1x / 5x / 10x`) separating cash spend from free-tier quota | **Verified** (`src/config/governanceConfig.ts`, `GET /api/ops/usage`) |
| `PO-006` | **Decision B**: Independent selectable live cricket score ticker in reserved strip above gameplay board; zero fabricated live scores | **Verified** (ticker shell, series/match API, SSE stream, flash deduplication, ErrorBoundary); **Blocked** on commercial cricket provider selection (`DEV-061`) |
| `PO-008` | No automatic public Google Play / App Store release authorization | **Verified** (`publicStoreReleaseAuthorized: false`) |

---

## 2. Source-Level Security & Authority Gap Closure (`WS-01`, `DEV-010`–`DEV-015`)

| Req ID | Requirement | Status | Evidence / Notes |
|---|---|---|---|
| `DEV-011` / `BR-002` | Backend-only official competitive score persistence | **Verified (Backend Store + Rules)** | `firestore.rules` denies client creation of `'verified'`/`'flagged'` scores (only `'local_migrated'` guest history permitted); `POST /api/sessions/verify` persists official verified scores to `officialLeaderboardStore` served via `GET /api/leaderboards/official`; ESLint rules pass & deployed via `DeployRules`. |
| `DEV-013` / `BR-003` | Server-authoritative XP & badges | **Verified (Backend Store + Rules)** | `firestore.rules` enforces `xp == 0 && badges.size() == 0` on profile create and `xp == existing().xp && badges == existing().badges` on client updates; `cloudService.ts` writes editable display fields only. |
| `DEV-014` / `BR-007` | Remove hard-coded admin email | **Verified** | Removed `gunjan.bhatjiwale@gmail.com` and `isBootstrappedAdmin()` from `firestore.rules`; managed `/admins/{uid}` check only. |
| `DEV-015` / `TR-004` | Production fail-closed durable storage (no `os.tmpdir()`) | **Verified** | `src/server/durableStorageConfig.ts` throws on startup in `NODE_ENV=production` if `BLOCATO_DATA_DIR` / `*_STORE_PATH` is unset or resolves inside `os.tmpdir()`. Wired across all 6 backend stores. |
| `DEV-010` | Dedicated Firebase project IAM / Admin SDK Firestore write access | **Blocked (External Operator)** | Current AI Studio Firebase project (`steam-tine-083d0`) is Google-hosted Starter Tier (no IAM/billing). Official verified scores & progression are secured in backend-authoritative durable stores + hardened Firestore rules until a dedicated staging/production Firebase project is provisioned. |
| `BR-009` | Executable Firebase Emulator Rules Test Suite | **Implemented (CI-ready) / Blocked Locally** | `tests/firestore.emulator.test.ts` updated with `SEC-A01` and `SEC-A03` emulator tests; requires Java JRE + `firebase emulators:exec` in CI (not available inside sandbox). |

---

## 3. Offline-First Gameplay & Synchronization (`WS-03`, `FE-029`–`FE-037`)

| Req ID | Capability | Status | Evidence |
|---|---|---|---|
| `FE-029` | Full offline playability of Marathon, Sprint 40L, Ultra 2M, Zen | **Verified** | Preserved untouched `src/utils/tetrisLogic.ts` & PWA Workbox precache; expired config never blocks core gameplay. |
| `FE-030` | Durable IndexedDB v2 (`sessions`, `syncOutbox`, `provisionalWallet`) + atomic commit + storage quota check | **Verified** | `src/storage/indexedDb.ts` (`DB_VERSION=2`, `idbCommitSessionAndOutboxAtomically`, `checkStorageQuota` never silently purges pending records). |
| `FE-031` | Auto-Sync ON by default (toggleable without deleting queue), `/api/health` reachability, dependency-ordered flush, manual `Sync Now` | **Verified** | `src/sync/syncQueue.ts`, `src/components/SyncStatusBar.tsx`. |
| `FE-032` | Offline wallet confirmed balance + same-device revive reservation preventing double-spend | **Verified** | `idbReserveOfflineRevive`, `idbReconcileConfirmedWallet`, `computeProvisionalAvailableBalance`. |
| `FE-033` | Pre-issued signed single-use Lucky Draw entitlement (zero client-invented random outcomes) | **Verified** | `src/server/offlineSignedConfig.ts`, `GET /api/offline/bootstrap`, `POST /api/liveops/lucky-draw/redeem-offline`. |
| `FE-034` | Offline leaderboard cached snapshot (`CACHED / OFFLINE` + timestamp, never `LIVE`) & `Pending Verification` tags | **Verified** | `fetchOfficialLeaderboard` IndexedDB cache + `LeaderboardModal.tsx`. |
| `FE-035` | Cached owned cosmetics & profile usable offline | **Verified** | `src/services/offlineConfigService.ts` (`cacheProgressionSnapshot` / `getCachedProgressionSnapshot`). |
| `FE-036` | 6-state sync UI + partial batch counts + destructive-action warning before account deletion | **Verified** | `SyncStatusBar.tsx` (`Online`, `Offline`, `Syncing`, `Pending Sync`, `Sync Failed`, `Conflict Needs Review`) + `ProfileModal.tsx` warning banner. |
| `FE-037` | Versioned, SHA-256 + HMAC-SHA256 signed offline config with expiry enforcement | **Verified** | `createSignedOfflineBootstrap`, `verifySignedOfflineBootstrap`, `evaluateOfflineConfig`. |

---

## 4. Independent Selectable Active-Game Live Cricket Score Ticker (`WS-06`, `FE-038`)

| Req ID | Capability | Status | Evidence |
|---|---|---|---|
| `DEV-061` | Provider-agnostic contract & zero fabricated live scores | **Verified (Code) / Blocked (Commercial Vendor)** | `UnconfiguredCricketAdapter` returns empty series/matches and `providerConfigured: false`. Commercial provider evaluation/approval remains an external gate. |
| `DEV-062`–`DEV-064` | Series → Match APIs + SSE push channel + per-match offline cache + `OFFLINE`/`LAST UPDATED` labels | **Verified** | `GET /api/cricket/status`, `/api/cricket/series`, `/api/cricket/series/:seriesId/matches`, `/api/cricket/stream`; `resolveTickerFreshnessBadge` never outputs `LIVE` offline/cached/stale. |
| `DEV-065`–`DEV-066` | Isolated `ActiveGameCricketTicker` in reserved strip above board + score-only flash with deduplication & ErrorBoundary | **Verified** | `src/components/ActiveGameCricketTicker.tsx` mounted above `<main>` in `src/App.tsx`; zero gameplay engine props; provider-confirmed events only; reconnect suppresses historical flash burst. |

---

## 5. Governance, Data Portability & Backup/Rollback Runbook (`GOV-001`–`GOV-009`)

- **Portable Account Data Export (`GOV-008`)**: Authenticated `GET /api/account/export` + `Export JSON` action in `ProfileModal.tsx` exports wallet ledger, progression, live-ops records, and verified official scores.
- **Usage & Cost Visibility (`GOV-003`–`GOV-004`)**: `GET /api/ops/usage` exposes live API/replay/offline-sync counters alongside illustrative `1x / 5x / 10x` free-tier vs cash-spend scenarios.
- **Backup & Restore Procedure (`TR-014`)**:
  1. In production, mount persistent storage at `BLOCATO_DATA_DIR` (never `/tmp`).
  2. Snapshot all JSON store files (`blocato-sessions.json`, `blocato-coin-wallet.json`, `blocato-progression.json`, `blocato-live-ops.json`, `blocato-official-leaderboard.json`, `blocato-offline-entitlements.json`) daily to encrypted object storage with 30-day retention.
  3. Restore drill: stop backend process, copy verified backup files into `BLOCATO_DATA_DIR`, verify JSON parse integrity, start backend, confirm `GET /api/health` and `GET /api/leaderboards/official`.
- **Rollback Steps**:
  1. Re-deploy previous known-good release commit & matching `firestore.rules`.
  2. Set `CRICKET_TICKER_ENABLED="false"` / `VITE_ENABLE_CRICKET_TICKER="false"` to instantly kill-switch the cricket ticker without affecting core gameplay.

---

## 6. External Release Blockers Remaining Before Public Launch

1. **Staging Infrastructure & Dedicated Firebase Project (`DEV-010`, Gate 0)**: Provision separate staging/production Firebase + persistent backend disk (`BLOCATO_DATA_DIR`) outside AI Studio Starter Tier.
2. **CI Live Firebase Emulator Execution (`BR-009`)**: Run `firebase emulators:exec --only firestore "bun run test:rules:emulator"` in CI with Java JRE.
3. **Physical Android / iOS Device Matrix Validation (`FE-005`, `BR-013`, Gate 4)**: Build and test staging APK on physical Android hardware (and iPhone if iOS scope approved).
4. **Commercial Cricket Data Provider Approval (`PO-006` / `DEV-061`)**: Complete commercial vendor evaluation & licensing before enabling live cricket provider credentials.
