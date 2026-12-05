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
