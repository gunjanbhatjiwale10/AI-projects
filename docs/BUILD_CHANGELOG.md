# Blocato® Arcade — Build Changelog & v1.3 Stabilization Disposition

**Baseline Specification**: Blocato® Arcade Build Requirements & Stabilization Specification v1.3  
**Firebase Project**: `steam-tine-083d0` (Google-hosted Starter Tier — no Cloud Billing / no IAM)  
**Firestore Database ID**: `ai-studio-blocatoarcade-07e1525d-b2c3-45b4-9fd3-c3a6e320f6dc`  
**Package Manager & Runtimes**: Bun `1.4.5` (`bun.lock`, `bun install --frozen-lockfile`), Node.js `>=22.0.0`  

---

## 1. Requirement-by-Requirement Disposition Matrix (BR-001 – BR-018)

| ID | Priority | Requirement | Status in This Build | Evidence / Remaining Gate |
| --- | --- | --- | --- | --- |
| **BR-001** | P0 | Deterministic dependency management | **Implemented & Verified** | Standardized on Bun (`bun.lock`, `packageManager: "bun@1.4.5"`, `engines` pinned in `package.json`). All GitHub Actions workflows (`ci.yml`, `android-build.yml`, `ios-build.yml`) use `bun install --frozen-lockfile` (eliminated broken `npm ci`). |
| **BR-002** | P0 | Backend-only official score persistence | **Blocked on Starter Tier -> GCP Upgrade** | Server verifies Firebase ID token (`requireAuth`), derives UID strictly from token (`SEC-A02`), enforces mandatory replay, and signs receipts. Moving Firestore `scores` writes exclusively to Firebase Admin SDK and setting `allow create: if false` in `firestore.rules` requires upgrading `steam-tine-083d0` from Google-hosted Starter Tier to a user-owned GCP project with Cloud Billing + IAM (`roles/datastore.user`). |
| **BR-003** | P0 | Server-authoritative XP and badges | **Blocked on Starter Tier -> GCP Upgrade** | Same Starter Tier IAM constraint: server-side Admin SDK progression writes (`xp`, `badges`) and locking `profiles` updates to cosmetic fields only require a user-owned GCP project with IAM. |
| **BR-004** | P0 | Mandatory deterministic replay for ranked sessions | **Implemented & Verified** | `src/server/antiCheat.ts` now strictly rejects ranked (`marathon`, `sprint`, `ultra`) online runs without placements (`MISSING_RANKED_PLACEMENTS`), with non-contiguous/reordered/duplicated `seq` (`NON_CONTIGUOUS_PLACEMENT_SEQUENCE`), truncated transcripts (`TRUNCATED_PLACEMENT_TRANSCRIPT`), illegal moves, or forged T-Spins. Tested by `SEC-A04` & `SEC-A05`. |
| **BR-005** | P0 | Durable sessions and idempotency | **Implemented & Verified** | Created `src/server/sessionStore.ts` (`FileBackedDurableSessionStore` with exclusive lockfile + atomic temp-file rename + 24h idempotency TTL cleanup). Tested across two separate manager instances & simulated restarts (`SEC-A06`, `SEC-A07`, `SEC-A08`). |
| **BR-006** | P0 | Signing secret & cryptographic configuration | **Implemented & Verified** | `src/server/security.ts` enforces fail-closed production startup on missing, `<32` char, or `<10` unique-char low-entropy secrets (`SEC-A09`), plus `SESSION_SIGNING_SECRET_PREVIOUS` + constant-time `verifyReceiptSignature` for zero-downtime key rotation. |
| **BR-007** | P0 | Administrator authorization (role claims) | **Blocked on Starter Tier -> GCP Upgrade** | Setting/managing Firebase custom claims (`admin: true`) requires `firebase-admin` `setCustomUserClaims()` (IAM-gated; unavailable on Starter Tier). Post-upgrade runbook documented in `docs/DATA_RETENTION_AND_SECURITY.md`. |
| **BR-008** | P0 | Account deletion lifecycle | **Partially Implemented (Client Resumable Lifecycle Verified; Server Admin Cleanup Blocked on Starter Tier)** | `src/services/cloudService.ts` + `src/components/ProfileModal.tsx` now record `accountStatus: 'deletion_requested'` first, track per-doc failures, handle `auth/requires-recent-login` without falsely claiming completion, and support clean retry (`SEC-A11`). Server-side Admin SDK deletion of immutable `/migrations/*` & `/scores/*` requires GCP upgrade. |
| **BR-009** | P0 | Firebase security rules test suite | **Implemented (CI Emulator Ready; Container Lacks Java)** | Added `firebase.json`, `tests/firestore.emulator.test.ts` (`@firebase/rules-unit-testing`), `bun run test:rules:emulator`, and `firestore-rules-emulator` CI job with Java 17 + `firebase emulators:exec --only firestore`. Local AI Studio container lacks a Java JRE, so live emulator execution runs in GitHub Actions CI. |
| **BR-010** | P0 | Rate limiting and abuse controls | **Implemented & Verified** | Added `RateLimitStore` + `FileBackedRateLimitStore` (`RATE_LIMIT_STORE_PATH`) for multi-instance shared limits, strict Express `trust proxy` IP resolution, and documented endpoint limits in `docs/DATA_RETENTION_AND_SECURITY.md`. |
| **BR-011** | P0 | Capacitor build reproducibility | **Implemented & Verified (Web/Mobile Bundle)** | Aligned `android-build.yml`, `ios-build.yml`, and `package.json` Capacitor scripts with Bun frozen-lockfile. `bun run build:mobile` verified cleanly with PWA service worker disabled on native builds while preserved on web/PWA builds. |
| **BR-012** | P0/P1 | Native auth capability truthfulness | **Implemented & Verified** | `src/components/AuthModal.tsx` now shows only platform-supported native providers on Capacitor builds (Google on Android/iOS, Apple on iOS only), explicitly marks Facebook & X as web-only/deferred on native mobile, and updates terms/footer copy truthfully. |
| **BR-013** | P0 | Physical-device validation | **External Manual Gate** | Requires physical Android device and physical iPhone sign-off before store submission. |
| **BR-014** | P0 | Offline-first local gameplay | **Verified** | All 4 modes playable offline; local scores/settings persist in IndexedDB/localStorage; offline results cannot receive `verified` status (`SEC-A13`). |
| **BR-015** | P0 | Reliable synchronization queue | **Implemented & Verified** | `src/sync/syncQueue.ts` persists to IndexedDB before reporting queued, uses bounded exponential backoff with ±20% jitter (capped at 60s), classifies permanent vs transient errors, and surfaces permanent failures in ProfileModal with Retry/Dismiss actions. |
| **BR-016** | P1 | Cricket provider evaluation & approval | **External Approval Pending** | Ticker remains hidden and API returns `unavailable` with zero fabricated matches (`SEC-A14`). |
| **BR-017** | P1 | Cricket feed normalization & backend API | **Verified (Unconfigured Safe State)** | Server-side adapter contract, central TTL caching, and strict IPL + India-in-ICC eligibility enforced and tested. |
| **BR-018** | P1 | Cricket ticker, summary & offline presentation | **Verified** | Home-screen only, compact summary only, `CACHED`/`STALE` labels enforced (`SEC-A15`), hidden when no cache exists offline. |

---

## 2. Files Changed in v1.3 Stabilization Build

- **Created**:
  - `firebase.json` — Firestore rules & emulator configuration.
  - `.github/workflows/ci.yml` — Clean-checkout Bun install, typecheck, rules lint, Vitest suite, web/mobile builds, and Java 17 Firestore Emulator rules job.
  - `src/server/sessionStore.ts` — Durable lockfile + atomic temp-rename session & idempotency store.
  - `tests/firestore.emulator.test.ts` — Executable `@firebase/rules-unit-testing` security rules suite.
  - `docs/BUILD_CHANGELOG.md` — This changelog and v1.3 disposition matrix.
  - `docs/DATA_RETENTION_AND_SECURITY.md` — Key rotation, rate-limit policy, deletion/retention policy, and Starter Tier -> GCP upgrade runbook.
- **Modified**:
  - `package.json` — Pinned `packageManager` & `engines`; added `lint:rules`, `test:rules:emulator`; aligned Capacitor scripts to Bun.
  - `.github/workflows/android-build.yml`, `.github/workflows/ios-build.yml` — Replaced `npm ci` / `npx` with `oven-sh/setup-bun@v2` + `bun install --frozen-lockfile` + `bunx`.
  - `.env.example` — Added `SESSION_SIGNING_SECRET_PREVIOUS`, `SESSION_STORE_PATH`, and `RATE_LIMIT_STORE_PATH`.
  - `src/server/antiCheat.ts` — Mandatory contiguous seeded replay for ranked runs (`BR-004`), durable session store integration (`BR-005`), receipt signature rotation verifier (`BR-006`).
  - `src/server/security.ts` — Signing secret entropy enforcement + rotation secret helper (`BR-006`), shared `FileBackedRateLimitStore` (`BR-010`).
  - `src/sync/syncQueue.ts` — Bounded jittered backoff, permanent error classification, persistent `permanentFailures` surfacing + retry/dismiss controls (`BR-015`).
  - `src/services/cloudService.ts` — Resumable two-phase `executeResumableAccountDeletion` & `deleteAccountAndData` (`BR-008`, `SEC-A11`).
  - `src/components/ProfileModal.tsx` — Truthful deletion result handling and permanent sync failure UI controls.
  - `src/components/AuthModal.tsx` — Platform-truthful native social auth provider visibility (`BR-012`).
  - `tests/antiCheatAndSync.test.ts`, `tests/seededReplayAndCricket.test.ts` — Expanded adversarial test coverage (`SEC-A04` – `SEC-A09`, `SEC-A11`, `SEC-A13`, shared rate limiter, jittered backoff).
- **Unchanged (Protected Core Gameplay)**:
  - `src/utils/tetrisLogic.ts` — Untouched.
  - `src/App.tsx` — Untouched (existing seeded `placementsRef` capture preserved intact).

---

## 3. Rollback Instructions

1. **Revert backend durability/replay changes**: Restore `src/server/antiCheat.ts` and `src/server/security.ts` from the prior commit and remove `src/server/sessionStore.ts` if reverting to process-local session storage (not recommended for production).
2. **Revert CI workflow changes**: Restore `.github/workflows/android-build.yml` and `.github/workflows/ios-build.yml`, and delete `.github/workflows/ci.yml` and `firebase.json`.
3. **Revert client deletion/auth UI changes**: Restore `src/services/cloudService.ts`, `src/components/ProfileModal.tsx`, `src/components/AuthModal.tsx`, and `src/sync/syncQueue.ts`.
4. **Clear local permanent-failure cache if needed**: Remove `localStorage` key `blocato_sync_permanent_failures_v1`.

---

## 4. v1.4 Gameplay Enhancement Addendum Disposition (FE-001 – FE-008 & Section 16)

All v1.3 requirements remain in force. v1.4 P0/P1 requirements were implemented incrementally while preserving `src/utils/tetrisLogic.ts`, SRS physics, 7-bag generation, and approved line-wipe scoring (`1L 1x, 2L 2x, 3L 3x, 4L 4x`, zero drop points). Out-of-scope P2/P3 items (`FE-009`–`FE-014`) were intentionally excluded.

| ID | Priority | Requirement | Status in This Build | Evidence / Remaining Gate |
| --- | --- | --- | --- | --- |
| **FE-001** | P1 | Score-milestone slow-motion power-up | **Implemented & Automated-Tested** | Centralized in `src/config/gameplayConfig.ts` (`SLOW_MOTION_CONFIG`, clamped 5–10s), evaluated non-stacking in `src/utils/gameplayEnhancements.ts`, slows gravity `dropTimerRef` ONLY while `gameClockRef` stays strictly real-time, HUD countdown in `TetrisBoard`, transcript verified server-side by `validateSlowMotionTranscript`. |
| **FE-002** | P1 | Gold coin wallet & game-over reward | **Implemented & Automated-Tested (Starter Tier Note)** | Durable atomic ledger (`src/server/coinWalletStore.ts`), `GET /api/wallet` & idempotent `POST /api/wallet/reward` in `server.ts`, explicit guest policy (`COIN_ECONOMY_CONFIG.guestPolicy`: no client-only guest wallet). Note: cross-device Firestore wallet sync upgrades to Firestore Admin SDK once `steam-tine-083d0` moves off Starter Tier. |
| **Sec. 16** | P1 | One-revive-per-session ranked Continue | **Implemented & Automated-Tested** | Atomic `POST /api/sessions/revive` (fixed `reviveCostCoins`, 1 max per session, idempotent, compensating refund on session failure), deterministic board recovery clearing top 4 occupied visible rows with 0 score/line credit (`applyDeterministicReviveRecovery`), preserves session ID & ranked eligibility, server replay verifies `reviveAtSeq` and rejects forged `claimedRevived`, visibly marked `· Revived` in `LeaderboardModal` and `GameOverModal`. |
| **FE-003** | P1 | Game-over navigation | **Implemented & Verified** | `GameOverModal` provides **Play Again**, **Continue** (only when revive is available & affordable), **View Results**, and **Main Menu** (no browser refresh; cleanly stops loops/timers/audio without duplicate submission). |
| **FE-004** | P1 | Hold mechanic correctness & usability | **Implemented & Automated-Tested** | `executeHoldTransition` enforces one Hold per active piece, validates spawn collision/top-out on both empty hold and occupied swap, `e.repeat` keyboard guard in `App.tsx`, accessible `RDY`/`LOCK` disabled states in `HoldQueue` & `TouchControls`. |
| **FE-005** | P0 | Dedicated staging Android APK for physical-device testing | **CI Configured; Physical Device Test Pending** | `capacitor.config.ts` & `.github/workflows/android-build.yml` default to `VITE_APP_ENV=staging` (`com.blocato.arcade.staging`), outputting named APK + `.sha256` checksum + `build-metadata.json`. Physical-device checklist added to `MOBILE_BUILD.md`; public-store release remains blocked until manual device evidence is recorded. |
| **FE-006** | P0 | Distinct & explicit game-mode rules | **Implemented & Automated-Tested** | `GAME_MODE_RULES` displayed directly on `HomeScreen` mode cards before play (Marathon endurance, Sprint 40L completion clock, Ultra 2M exact 2:00 countdown, Zen unranked practice) plus live Sprint/Ultra mode clocks in gameplay HUD. |
| **FE-007** | P0 | Automatic pause on app/tab switching | **Implemented & Verified** | Hooks `document.visibilitychange`, `pagehide`, and Capacitor native `appStateChange`/`pause` (`src/utils/nativeBridge.ts`) to freeze board & real-time timers and show blocking Pause overlay with **Continue** (exact state restore) and **Restart** (clean session). |
| **FE-008** | P1 | Expanded game-over results summary | **Implemented & Verified** | Displays final score, lines, duration, level, mode objective outcome, primary Sprint time / Marathon-Ultra score, personal-best delta, Gold Coin reward breakdown + wallet balance, revive usage status, and unlocked session badges. |

### Section 20 Tunable Economy & Power-Up Defaults (`src/config/gameplayConfig.ts`)
Pending final product sign-off prior to public release:
- **Fixed Revive Cost**: `50` Gold Coins (`reviveCostCoins`, 1 max per session)
- **Deterministic Revive Recovery**: Clears top `4` occupied visible rows + hidden buffer, `0` bonus score/lines
- **Slow-Motion Duration & Factor**: `7,000 ms` (Marathon) / `6,000 ms` (Sprint, Ultra) within 5–10s window; `0.45` gravity speed factor
- **Slow-Motion Score Milestones**: Marathon `[1500, 4000, 8000, 15000, 25000, 40000]`, Sprint `[1200, 3000, 6000]`, Ultra `[1500, 3500, 7000, 12000]`, Zen disabled
- **Coin Reward Formula**: Superseded by v1.6 milestone-based coin economy below (`src/config/coinEconomyConfig.ts`).

---

## 5. v1.6 Refreshed Product Requirements Consolidation (FE-015 – FE-019)

Consolidates PRS v1.2, v1.3 stabilization, v1.4 gameplay addendum, and v1.5 free-to-play milestone-based coin economy decisions while preserving core gameplay (`src/utils/tetrisLogic.ts`) and excluding P2/P3 engagement features (`FE-009`–`FE-014`).

| ID | Priority | Requirement | Status in This Build | Evidence / Remaining Gate |
| --- | --- | --- | --- | --- |
| **FE-015** | P0 | Free-to-play policy | **Implemented & Automated-Tested** | All four core modes remain free (`FREE_TO_PLAY_POLICY` in `src/config/coinEconomyConfig.ts`); zero paid coin purchases, subscriptions, ad-based coin purchases, or pay-to-win perks. Home screen CTA updated to `PLAY MARATHON · FREE TO PLAY`. |
| **FE-016** | P0 | Milestone-based coin earning | **Implemented & Automated-Tested** | Replaced continuous score/line payout formula with predefined verifiable milestones (`ILLUSTRATIVE_MILESTONE_CATALOGUE`). `POST /api/wallet/reward` (`src/server/milestoneRewardService.ts`) requires a valid server-issued session, matching nonce, and deterministic `replaySeededPlacements` verification; client-submitted scores alone are rejected (`422 REPLAY_VERIFICATION_REQUIRED_FOR_COINS`). Ultra 2M milestone additionally enforces a server wall-clock guard. |
| **FE-017** | P0 | Milestone frequency & claim rules | **Implemented & Automated-Tested** | Every milestone centrally declares `rewardClass` (`one_time_account` vs `repeatable_gameplay`), `frequency` (`once_per_account`, `once_per_session`, `once_per_day`), `maxClaimsPerPeriod`, `resetTimezone` (`UTC`), and `eligibleModes`. Enforced atomically in `src/server/coinWalletStore.ts` (schema v2) and surfaced with name, coin amount, class, and next eligibility in `HomeScreen` and `GameOverModal`. |
| **FE-018** | P0 | Authoritative coin wallet & ledger | **Implemented & Automated-Tested (Starter Tier Note)** | Durable lockfile-backed ledger reconciles balance with immutable transaction records (`milestone_reward`, `revive_spend`, `revive_refund`), rejects client balance edits, and enforces guest no-local-wallet policy. Cross-device Firestore Admin SDK persistence activates when `steam-tine-083d0` upgrades off Starter Tier. |
| **FE-019** | P1 | Coin economy configuration separation | **Implemented & Automated-Tested** | `APPROVED_PRODUCTION_COIN_ECONOMY` is explicitly `null` and separated from `ILLUSTRATIVE_COIN_ECONOMY_BUNDLE` (`approvalStatus: 'illustrative_unapproved'`) in `src/config/coinEconomyConfig.ts` until Section 10 product sign-off is completed. |

### Section 10 Product Configuration Decisions Pending Final Sign-Off
1. Final production milestone catalogue, coin amounts, and eligible modes (`APPROVED_PRODUCTION_COIN_ECONOMY`).
2. Repeatable milestone frequency, per-session/daily caps, and reset timezone (`UTC` currently configured).
3. Final approved fixed revive cost (illustrative `50` Gold Coins) and deterministic board-recovery row count (illustrative top `4` occupied visible rows).
4. Confirmation of same-run milestone revive spending policy (currently `allowSameRunMilestoneRevive: true` after backend verification).
5. Final per-mode slow-motion score thresholds and durations (`5–10s`), plus Zen coin eligibility (`zenCoinEligible: false`).
6. Production shared database target (e.g. Firestore Admin SDK / managed DB after Starter Tier → user-owned GCP upgrade) and physical-device staging APK validation (`FE-005`).

---

## 6. v2.0 Complete Product Requirements & Phased Build Disposition (FE-009 – FE-014, Phase 5 Cycles, TR-012 – TR-014)

Builds incrementally on the verified v1.3/v1.4/v1.6 baseline while strictly preserving `src/utils/tetrisLogic.ts`, SRS physics, 7-bag generation, approved line-wipe scoring (`1L 1x, 2L 2x, 3L 3x, 4L 4x`, zero unapproved score multipliers), and the free-to-play policy (no paid coins, subscriptions, ad-based coin purchases, or pay-to-win advantages). Out-of-scope discovery items (real-time multiplayer, tournaments with prizes, betting/fantasy, social chat, public UGC) remain excluded.

| ID | Priority | Requirement | Status in This Build | Evidence / Remaining Gate |
| --- | --- | --- | --- | --- |
| **FE-009** | P2 | Server-validated Achievements | **Implemented & Automated-Tested** | 10-achievement catalogue in `src/config/engagementConfig.ts` (mode, lines, score, skill events). Evaluated exclusively from server-replayed runs (`src/server/progressionStore.ts`), with idempotent coin/XP payout via `POST /api/progression/achievements/claim`, Achievement Centre UI (`ProgressionHubModal`), and newly-unlocked feedback in `GameOverModal`. |
| **FE-010** | P2 | Rotating Daily Missions (UTC) | **Implemented & Automated-Tested** | Deterministic 3-mission daily UTC rotation (`DAILY_MISSIONS_TIMEZONE = 'UTC'`, 6-mission non-excessive pool), server-side progress tracking from verified runs, idempotent `POST /api/progression/missions/claim` preventing duplicate/cross-day claims and timezone exploits. |
| **FE-011** | P2 | Enhanced Combo & Streak feedback | **Implemented & Verified** | Live unobtrusive `Combo xN · B2B` feedback pill rendered in `TetrisBoard` during active play while preserving approved line-wipe scoring (`0` unapproved score multipliers added). |
| **FE-012** | P2 | Per-mode Personal Statistics | **Implemented & Automated-Tested** | Server-side per-mode games played, personal bests, average & median score, total lines, total duration, Sprint best time, Quads/T-Spins/max combo, and revived counts (`authoritative: true`). Explicitly separated from Local / Guest Device Stats (`src/utils/localProgression.ts`, `authoritative: false`) in `ProgressionHubModal`. |
| **FE-013** | P3 | Cosmetic-Only Shop (Earned Coins) | **Implemented & Automated-Tested** | 8 cosmetic-only items (`ember`/`aurora`/`obsidian` themes, `crystal`/`wireframe`/`holo` block skins, `scanlines`/`ambient_glow` board effects — every item enforces `gameplayAdvantage: false`), atomic earned-coin purchase (`POST /api/shop/purchase` reconciled in append-only wallet ledger), ownership-checked equip (`POST /api/shop/equip`), and live rendering in `TetrisBoard` & `SettingsModal`. |
| **FE-014** | P3 | Personal-Best Ghost comparison | **Implemented & Automated-Tested** | Deterministic checkpoint recording & pace delta evaluator (`src/utils/leaderboardCycles.ts`) for Sprint 40L, Marathon, and Ultra 2M, stored on verified runs and locally for guest/offline runs, rendered as unobtrusive live `PB Ghost` pace indicator in `TetrisBoard` with user toggle (`enablePersonalBestGhost`) in `SettingsModal`. Zero gameplay or scoring impact. |
| **Phase 5** | P2 | Weekly & Monthly Official Leaderboard Cycles | **Implemented & Automated-Tested** | `src/utils/leaderboardCycles.ts` (`getLeaderboardCycleWindow` for ISO Monday 00:00 UTC Weekly & 1st 00:00 UTC Monthly windows), cycle filtering in `cloudService.fetchOfficialLeaderboard`, and `All-Time / Weekly / Monthly` segmented selector with UTC reset caption in `LeaderboardModal`. |
| **TR-012** | P0 | Deployment topology documentation | **Documented (External Staging Provisioning Pending)** | `docs/OPERATIONS_AND_TOPOLOGY.md` documents frontend/API hosting topology, Netlify `/api/*` proxy requirements, environment matrix, and coordinated release order. |
| **TR-013** | P1 | Structured observability & privacy-safe telemetry | **Implemented & Automated-Tested** | `src/server/observability.ts`, upgraded `GET /api/health` (version, uptime, store readiness, counters), allowlisted `POST /api/telemetry/event`, and `GET /api/analytics/summary` without logging secrets or PII. |
| **TR-014** | P1 | Backup, retention & disaster recovery runbook | **Documented (External Restore Drill Pending)** | `docs/OPERATIONS_AND_TOPOLOGY.md` defines backup cadence, RPO/RTO targets, ledger/progression restore steps, and rollback checklist. |

### Files Added / Modified in v2.0
- **Created**: `src/config/engagementConfig.ts`, `src/utils/leaderboardCycles.ts`, `src/utils/localProgression.ts`, `src/server/progressionStore.ts`, `src/server/observability.ts`, `src/components/ProgressionHubModal.tsx`, `tests/engagementAndCompetitiveV20.test.ts`, `docs/OPERATIONS_AND_TOPOLOGY.md`.
- **Modified**: `src/types/tetris.ts`, `src/utils/themes.ts`, `src/server/coinWalletStore.ts`, `src/server/antiCheat.ts`, `server.ts`, `src/services/cloudService.ts`, `src/components/TetrisBoard.tsx`, `src/components/LeaderboardModal.tsx`, `src/components/SettingsModal.tsx`, `src/components/HomeScreen.tsx`, `src/components/GameOverModal.tsx`, `src/App.tsx`, `docs/BUILD_CHANGELOG.md`.
- **Unchanged (Protected Core Engine)**: `src/utils/tetrisLogic.ts` (untouched).

### Remaining External & Section 14 Product Gates
1. **Section 14 Product Sign-offs**: Final production economy/achievement/mission/cosmetic prices, reset timezone confirmation (`UTC`), revive cost/board-recovery approval, and leaderboard tie-break/friends privacy approval.
2. **Infrastructure & Staging Gates**: Provisioning dedicated staging Netlify + staging Firebase/GCP project (Starter Tier → user-owned GCP upgrade to enable Firebase Admin SDK Firestore persistence for official scores, wallet ledger, and progression), plus executing live backup/restore drill.
3. **Physical-Device Android Beta (`FE-005`)**: Running the staging APK checklist on representative physical Android devices; iOS remains deferred pending separate approval.

### Rollback Instructions (v2.0)
1. Remove v2.0 API routes (`/api/progression*`, `/api/shop/*`, `/api/telemetry/event`, `/api/analytics/summary`) in `server.ts` and revert `src/server/coinWalletStore.ts` to schema v2 if rolling back cosmetic/program rewards.
2. Revert UI entry points (`ProgressionHubModal` trigger in `HomeScreen.tsx` / `App.tsx`, PB Ghost HUD & cosmetic rendering props in `TetrisBoard.tsx`, cycle tabs in `LeaderboardModal.tsx`).
3. Clear local PB ghost cache key `blocato_pb_ghosts_v1` if needed; existing core gameplay, local leaderboard, and IndexedDB player records remain unaffected.

---

## 7. v2.1 Daily Engagement & Live-Ops Disposition (FE-020 – FE-028)

Extends the verified v2.0 baseline with server-authoritative daily engagement and live-ops features aligned to **Complete Product Requirements & Phased Build Specification v2.1 (Sections 16–23)**. Strictly preserves `src/utils/tetrisLogic.ts`, SRS physics, 7-bag generation, approved line-wipe scoring (`1L 1x, 2L 2x, 3L 3x, 4L 4x`), and free-to-play guardrails (zero paid spins, zero energy/life timers, zero cash prizes, zero paid trail skips, zero gameplay-affecting cosmetics).

| ID | Priority | Requirement | Status in This Build | Evidence / Remaining Gate |
| --- | --- | --- | --- | --- |
| **FE-020** | P2 | Daily Lucky Draw Circle | **Implemented & Automated-Tested** | 1 free spin/account/day in `Asia/Kolkata` (IST), published probability bands summing to 100%, server-side CSPRNG (`crypto.randomInt`), atomic wallet credit + idempotency (`POST /api/liveops/lucky-draw/spin`), draw history, odds transparency & instant-skip / reduced-motion wheel UI (`DailyLuckyDrawPanel`). Zero paid spins or cash conversion. |
| **FE-021** | P2 | Six-Day Daily Sign-In & Play Streak | **Implemented & Automated-Tested** | 6-day reward track (`POST /api/liveops/streak/claim`). Day qualifies ONLY after >= 1 backend-verified ranked game (login alone never counts; Zen excluded; multiple games same IST day = 1 day; missed day resets; `allowGraceDay: false`); Day 6 bonus + atomic cycle rollover. |
| **FE-022** | P2 | Daily Missions | **Retained & Automated-Tested** | Existing server-validated rotating Daily Missions (`FE-010`) integrated cleanly inside the unified Engagement & Rewards Hub. |
| **FE-023** | P2 | Treasure Trail / Linear Milestone Path | **Implemented & Automated-Tested** | 8-step sequential non-skippable account-level path (`POST /api/liveops/trail/claim`) driven by cumulative verified runs/lines/score/modes, unlocking Step 5 cosmetic (`cos_fx_scanlines` or +35 coins fallback) and Step 8 badge (`trail_master_v21`). Zero paid skips. |
| **FE-024** | P2 | Weekly Asynchronous Tournaments | **Implemented & Automated-Tested** | Mode-specific weekly IST boards (`marathon`, `sprint`, `ultra`; Zen excluded), best valid verified result per account, deterministic tie-breaks (`sortTournamentEntriesDeterministic`), revived runs eligible & visibly flagged `Revived`, deterministic finalization & idempotent payout claim (`POST /api/liveops/tournaments/claim`). |
| **FE-025** | P3 | Performance Streak Challenge | **Explicitly Deferred (Section 16.7 & 21)** | Deferred per spec until daily missions and tournament integrity are proven in live beta. |
| **FE-026** | P3 | Block Collection Album & Cosmetic Sets | **Implemented & Automated-Tested** | Visual collection gallery (`CollectionAlbumPanel`) showing swatches, owned/locked status, unlock sources, and 3 curated Cosmetic Sets granting non-competitive showcase badges only (`rewardCoins: 0`, `gameplayAdvantage: false`). |
| **FE-027** | P3 | Weekend / Seasonal Events | **Implemented & Automated-Tested** | Server-scheduled asynchronous individual IST events (`Weekly Precision Blitz`, `Weekend Marathon Endurance`, `Sprint 40L Time Trial`) with `scheduled`/`active`/`ended` states, verified-session progress, and idempotent claims (`POST /api/liveops/events/claim`). Zero paid entry or cash prizes. |
| **FE-028** | P3 | Player Level & Profile Showcase | **Implemented & Automated-Tested** | Server-authoritative deterministic XP curve (`computePlayerLevelFromXp`: `150 + (level - 1) * 100` XP/level), level progress showcase & collection highlights in `ProfileModal`, plus persisted Profile Showcase Privacy toggles (`POST /api/liveops/profile-privacy`). |

### Files Added / Modified in v2.1
- **Created**: `src/config/liveOpsConfig.ts`, `src/server/liveOpsStore.ts`, `src/components/LiveOpsPanels.tsx`, `tests/liveOpsV21.test.ts`.
- **Modified**: `src/server/coinWalletStore.ts`, `src/server/progressionStore.ts`, `src/server/observability.ts`, `server.ts`, `src/services/cloudService.ts`, `src/components/ProgressionHubModal.tsx`, `src/components/HomeScreen.tsx`, `src/components/ProfileModal.tsx`, `src/App.tsx`, `.env.example`, `docs/BUILD_CHANGELOG.md`.
- **Unchanged (Protected Core Engine)**: `src/utils/tetrisLogic.ts` (untouched).

### Section 22 Open Product Decisions Pending Sign-Off Before Production Enablement
1. **Daily Lucky Draw (`FE-020`)**: Final production reward bands, probability percentages, daily coin issuance cap, and whether any non-coin cosmetic outcome should be added (currently tagged `approvalStatus: 'illustrative_unapproved'`).
2. **Six-Day Streak (`FE-021`)**: Confirm missed-day reset vs. one grace day per cycle (`allowGraceDay: false` by default).
3. **Treasure Trail (`FE-023`)**: Approve final 8-step thresholds, path duration/repeatability, and reward amounts.
4. **Weekly Tournaments (`FE-024`)**: Approve eligible modes, best-result policy, tie-break rules, revived-run eligibility/flagging, and rank payout table.
5. **Timezone Confirmation**: Confirm `Asia/Kolkata` (IST) for v2.1 daily reset & tournament windows (and whether v2.0 Daily Missions should align from `UTC` to `IST`).
6. **Analytics & Staging/Device Gates**: Approve external analytics/retention settings, provision staging Firebase/GCP backend (off Starter Tier for cross-device Firestore Admin persistence), and complete physical Android device validation (`FE-005`).

### Rollback Instructions (v2.1)
1. Remove `/api/liveops*` routes and the `liveOpsStore.recordQualifyingVerifiedRun` hook in `server.ts`.
2. Revert `ProgressionHubModal.tsx`, `HomeScreen.tsx`, `ProfileModal.tsx`, and `App.tsx` to their v2.0 4-tab layout.
3. Optional durable store file `LIVE_OPS_STORE_PATH` can be archived independently without affecting wallet ledger (`COIN_WALLET_STORE_PATH`) or progression (`PROGRESSION_STORE_PATH`).





---

## v2.4 Release Notes — Security Authority Hardening, Offline-First Sync & Independent Active-Game Cricket Ticker (`2.4.0-rc1`)

- **WS-01 Security & Authority Hardening (`DEV-011`, `DEV-013`, `DEV-014`, `DEV-015`)**:
  - Removed hard-coded administrator email (`gunjan.bhatjiwale@gmail.com`) from `firestore.rules` (managed `/admins/{uid}` only).
  - Locked `/profiles/{userId}` so client creates initialize `xp: 0, badges: []` and client updates only mutate editable display fields; blocked deleted accounts from recreating profiles.
  - Locked `/scores/{scoreId}` so client creates only permit `'local_migrated'` guest history; official verified leaderboards now persist exclusively on the backend in `src/server/officialLeaderboardStore.ts` (`GET /api/leaderboards/official`).
  - Added fail-closed production storage validation (`src/server/durableStorageConfig.ts`) across all 6 backend durable stores (`NODE_ENV=production` rejects unset paths or `os.tmpdir()`).
  - Validated `firestore.rules` with ESLint (`bun run lint:rules`) and deployed rules via `DeployRules`.
- **WS-03 Offline-First Gameplay & Synchronization (`FE-029`–`FE-037`)**:
  - Upgraded IndexedDB to `DB_VERSION = 2` with immutable `sessions` records, atomic session+outbox commit, `provisionalWallet` same-device revive reservations, and non-destructive `checkStorageQuota()`.
  - Added signed offline bootstrap config (`GET /api/offline/bootstrap`) and pre-issued single-use signed Lucky Draw entitlements (`POST /api/liveops/lucky-draw/redeem-offline`) with zero client-invented randomness.
  - Upgraded `SyncQueueManager` + added `SyncStatusBar` (Auto-Sync ON by default, toggleable without deleting queue, `/api/health` reachability check, dependency-ordered flush, 6-state UI, `Sync Now`, and destructive-action warning in `ProfileModal`).
  - Added IndexedDB cached snapshots (`CACHED / OFFLINE`, never `LIVE`) and `Pending Verification` labels to `LeaderboardModal`.
- **WS-06 Independent Selectable Active-Game Live Cricket Score Ticker (`FE-038`, `PO-006` Decision B)**:
  - Added `GET /api/cricket/status`, `/api/cricket/series`, `/api/cricket/series/:seriesId/matches`, and bounded SSE push channel `GET /api/cricket/stream` (zero fabricated live scores when unconfigured).
  - Created isolated, ErrorBoundary-wrapped `ActiveGameCricketTicker` mounted in a reserved strip above the gameplay board in `src/App.tsx` (zero overlap, zero game-engine dependency, non-interrupting Series → Match selector, score-only flash with deduplication, provider-confirmed events only, reconnect burst suppression, and strict `OFFLINE`/`LAST UPDATED` labels).
- **WS-00 / WS-07 Governance, Telemetry & Data Portability (`GOV-001`–`GOV-009`)**:
  - Added `src/config/governanceConfig.ts`, `GET /api/ops/usage` (usage + 1x/5x/10x illustrative cost/free-tier scenarios), `GET /api/account/export` + JSON export UI in `ProfileModal.tsx`, and `docs/V24_TRACEABILITY_AND_GOVERNANCE.md`.

---

## v2.5 Release Notes — Verified-Score Reward Settlement Outbox, Repeatable Retention Rewards & Live Ops Hardening (`2.5.0-rc1`)

- **FIX-001 / DEV-055 — Authoritative Verified-Score Reward Settlement Outbox**:
  - Created `src/server/rewardSettlementStore.ts` (`MemoryRewardSettlementStore`, `FileBackedRewardSettlementStore`, `RewardSettlementService`) persisting immutable settlement intents keyed by `userId:sessionId:policyVersion` directly inside `POST /api/sessions/verify`.
  - Extended `src/server/antiCheat.ts` (`replaySeededPlacements` & `VerificationResult`) with backend-verifiable terminal-state detection (`topOutDetected`, `sprintObjectiveCompleted`, `terminalStateVerified`, `terminalReason`, `piecesProcessed`, `wallClockMs`).
  - Exposed `GET /api/wallet/settlements`, `POST /api/wallet/settlements/reconcile`, `POST /api/wallet/manual-adjustment`, and `GET /api/ops/reconciliation` in `server.ts`.
- **FIX-002 / DEV-057 — Durable Client Settlement Outbox & Reconciliation**:
  - Added `reconcile_reward_settlement` job handling and `PendingRewardSettlementRecord` persistence in `src/storage/indexedDb.ts`, `src/sync/syncQueue.ts`, and `src/services/cloudService.ts`, reusing the original `idempotencyKey` and reconciling on launch, foreground (`visibilitychange`), reconnect, and score sync without discarding pending entries until terminal confirmation.
- **FIX-003 / DEV-056 — Combined Atomic Retention + Milestone Wallet Calculation**:
  - Added `GameplayRetentionPolicy` & `ILLUSTRATIVE_RETENTION_POLICY` in `src/config/coinEconomyConfig.ts` and `creditCombinedSessionRewardsAtomically`, `recordManualAdjustmentAtomically`, `reconcileUserLedger`, and `reconcileAllLedgers` in `src/server/coinWalletStore.ts`.
- **FIX-004 / DEV-058 — Fail-Closed Production Configuration Gate**:
  - Added `evaluateProductionCoinIssuanceGate` so `NODE_ENV=production` refuses illustrative/unapproved coin payouts safely while preserving gameplay and verified score submission; retained `Asia/Kolkata` timezone defaults.
- **FIX-005 — Wallet UI & Error-State Truthfulness (`AT-UI-001`–`AT-UI-004`)**:
  - Upgraded `src/components/GameOverModal.tsx`, `src/components/ProgressionHubModal.tsx`, and `src/App.tsx` with explicit `pending`, `credited`, `no_reward_eligible`, and `rejected` states, visible `Reconcile` controls, recoverable Live Ops error banners, and stale-balance preservation (never resetting to zero on fetch failure).
- **FIX-006 / DEV-059 — Live Ops & Wallet Persistence Corruption Observability**:
  - Added `StoreCorruptionError` (`src/server/durableStorageConfig.ts`) across `FileBackedLiveOpsStore`, `FileBackedCoinWalletStore`, and `FileBackedRewardSettlementStore` so corrupt persisted JSON returns `503 STORE_CORRUPTED` + triggers an operational health alert rather than silently wiping player state.
- **FIX-007 / DEV-058 — Guest Exclusion & Verified Account Enforcement (`PO-010`)**:
  - Added `evaluateVerifiedAccountEligibility`, `requireVerifiedAccount`, and `requireAdminOperator` in `src/server/security.ts`, enforcing signed-in verified non-anonymous accounts on all coin-bearing APIs and blocking guest coin accrual or retroactive guest coin migration.
- **DEV-075 / DEV-076 / Section 41 — Acceptance Suite, Telemetry & Economy Simulation**:
  - Added `tests/v25RewardSettlementAndLiveOps.test.ts`, privacy-minimized reward telemetry & health alerts in `src/server/observability.ts`, 1x/5x/10x `simulateDailyCoinEconomy` in `src/config/coinEconomyConfig.ts`, and `docs/V25_REWARD_SETTLEMENT_AND_TRACEABILITY.md`.
- **Protected Core Gameplay**: `src/utils/tetrisLogic.ts` remains completely untouched.

---

## v2.6 Release Notes — Score Synchronisation, Queue Recovery & Daily Rewards API Stabilisation (`2.6.0-rc1`)

- **WS-08 Score Submission Contract & Validation (`DEV-077`–`DEV-082`)**:
  - Created canonical shared contract `src/contracts/scoreSubmissionContract.ts` (`score-submit-v2.6`) with strict per-field validation, legacy payload adaptation (preserving score/sessionId/idempotencyKey), and credential/payload redaction.
  - Hardened `POST /api/sessions/verify` in `server.ts` and `verifyAndPersistCompetitiveScore()` in `src/services/cloudService.ts` with safe JSON text parsing (eliminating WebKit `SyntaxError: The string did not match the expected pattern.` on non-JSON responses), structured `{ field, constraint, code, correlationId }` 400 errors, durable acknowledgement enforcement, and client/server environment & API version parity checks (`GET /api/version`, `BUILD_ID` / `VITE_BUILD_ID`).
- **WS-09 Durable Queue Recovery & Reconciliation (`DEV-083`–`DEV-089`)**:
  - Upgraded `src/sync/syncQueue.ts` and `src/storage/indexedDb.ts` to the explicit 7-state lifecycle (`queued`, `in_progress`, `retry_wait`, `failed_permanent`, `needs_review`, `synced`, `dismissed_by_user`), transient vs permanent retry classification, manual retry reusing original `idempotencyKey`, deliberate user-confirmed dismissal with durable exportable tombstones, and controlled per-item reconciliation (`POST /api/sessions/reconcile-check` + `reconcileReviewItems()`) for the observed 19 review items with zero silent deletion.
  - Updated `Last synced` to advance strictly on confirmed durable server acknowledgements with consistent queue counts.
- **WS-10 Daily Rewards API & Deployment Routing (`DEV-090`–`DEV-095`)**:
  - Added `netlify.toml` forwarding `/api/*` ahead of the `/*` SPA fallback, fixed `fetchLiveOpsSnapshotWithStatus()` `treasureTrail.nodes` schema bug, added structured JSON `404` for unknown `/api/*` routes in `server.ts`, and returned explicit Daily Rewards application states (`available`, `already_claimed`, `not_yet_eligible`, `configuration_disabled`) instead of 404s.
- **WS-11 Production Reward Configuration Gate & Truthful UI (`DEV-096`–`DEV-102`, `UI-001`–`UI-004`, `OPS-001`–`OPS-003`)**:
  - Added formal `ConfigurationApprovalMetadata` and fail-closed `evaluateLiveOpsProductionGate()` in `src/config/liveOpsConfig.ts` + `src/server/liveOpsStore.ts` (`APPROVED_PRODUCTION_LIVE_OPS_CONFIG = null` pending `PO-015`).
  - Removed hardcoded `"Published Server Odds (100% Total · Illustrative Config)"` from `src/components/LiveOpsPanels.tsx`; Daily Draw hides active wheel/spin controls whenever loading, offline, unauthenticated, version-mismatched, errored, or configuration-disabled, and isolates demo odds strictly to non-production builds with an explicit demo banner.
  - Upgraded `src/components/SyncStatusBar.tsx` with separated Device vs API reachability, full non-truncated Error Details, Reconcile All, Export Diagnostics, and two-step confirmed tombstone dismissal.
- **Verification & Evidence Pack**:
  - Added `tests/v26ScoreSyncAndDailyRewards.test.ts` (`AT-SYNC-001`–`009`, `AT-API-001`–`005`, `AT-RWD-001`–`007`, `OPS-001`–`002`) and `docs/V26_INCIDENT_DIAGNOSIS_AND_EVIDENCE.md` (`EV-001`–`EV-010`).
  - **Protected Core Gameplay (`PO-016`)**: `src/utils/tetrisLogic.ts` remains completely untouched.


