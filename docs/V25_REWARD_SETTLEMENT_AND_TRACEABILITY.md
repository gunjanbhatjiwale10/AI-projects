# Blocato® Arcade — v2.5 Reward Settlement, Hardening & Traceability Matrix

**Baseline Specification**: Blocato® Arcade Development Requirements v2.5 (`9 December 2026`, extends v2.4)  
**Build Identifier**: `2.5.0-rc1`  
**Status Rule**: Follows v2.4 Section 28.1 evidence-based status vocabulary. Automated verification in this repository is distinguished explicitly from external staging, physical-device, and Product Owner approval gates.

---

## 1. Product-Owner Decisions (PO-009 – PO-012)

| Decision ID | Policy | Implementation Status | Source Reference |
| --- | --- | --- | --- |
| **PO-009** | Gold Coins earned through both milestone rewards AND repeatable gameplay retention rewards | **Implemented & Verified (Automated); Numeric Approval Pending** | `src/config/coinEconomyConfig.ts`, `src/server/rewardSettlementStore.ts`, `src/server/coinWalletStore.ts` |
| **PO-010** | Guest players cannot hold or earn Gold Coins (no guest wallet, no retroactive guest coin conversion) | **Verified (Automated)** | `src/config/coinEconomyConfig.ts`, `src/server/security.ts` (`requireVerifiedAccount`), `src/storage/indexedDb.ts`, `src/components/GameOverModal.tsx` |
| **PO-011** | Paid monetization remains prohibited; all core play remains free | **Verified (Automated)** | `src/config/coinEconomyConfig.ts` (`freeToPlayPolicy`), `src/config/governanceConfig.ts` |
| **PO-012** | Reward credit is server-authoritative, replay-verified, idempotent, and ledger-backed | **Verified (Automated)** | `src/server/antiCheat.ts`, `src/server/rewardSettlementStore.ts`, `src/server/coinWalletStore.ts`, `server.ts` |

---

## 2. Work Items & Fixes Traceability (FIX-001 – FIX-007 / DEV-055 – DEV-059, DEV-075 – DEV-076)

| Fix / Work Item | Scope | Primary Source Files | Automated Test Coverage | Status |
| --- | --- | --- | --- | --- |
| **FIX-001 / DEV-055** | Settle rewards inside verified-score flow (`POST /api/sessions/verify`) using immutable durable settlement outbox (`userId:sessionId:policyVersion`) | `src/server/rewardSettlementStore.ts`, `server.ts`, `src/server/antiCheat.ts` | `AT-RWD-001`, `AT-RWD-004`, `AT-RWD-005`, `AT-RWD-014`, `AT-RWD-016` | **Verified (Automated); Staging Pending** |
| **FIX-002 / DEV-057** | Durable client settlement outbox in IndexedDB, reusing original `idempotencyKey`, reconciling on launch/foreground/reconnect/score-sync | `src/storage/indexedDb.ts`, `src/sync/syncQueue.ts`, `src/services/cloudService.ts`, `src/App.tsx` | `AT-RWD-011`, `AT-RWD-012`, `AT-RWD-013` | **Verified (Automated); Physical Device Pending** |
| **FIX-003 / DEV-056** | Combined atomic retention + milestone + daily retention cap + combined daily issuance cap + ledger reconciliation + audited manual adjustment | `src/server/coinWalletStore.ts`, `src/server/rewardSettlementStore.ts` | `AT-RWD-002`, `AT-RWD-006`, `AT-RWD-007`, `AT-RWD-008`, `AT-RWD-009`, `AT-RWD-010`, `AT-RWD-015`, `AT-RWD-017` | **Verified (Automated); Staging Pending** |
| **FIX-004 / DEV-058** | Fail-closed production configuration gate (`NODE_ENV === 'production'` disables illustrative payouts safely while preserving gameplay & score verification); `Asia/Kolkata` timezone alignment | `src/config/coinEconomyConfig.ts`, `src/server/rewardSettlementStore.ts`, `src/server/milestoneRewardService.ts` | `FIX-004`, `AT-LO-002` | **Verified (Automated); PO Numeric Approval Pending** |
| **FIX-005** | Wallet UI & error-state correction (pending, credited, ineligible/rejected, stale balance preservation without zero reset, visible Reconcile action) | `src/components/GameOverModal.tsx`, `src/components/ProgressionHubModal.tsx`, `src/App.tsx`, `src/services/cloudService.ts` | `AT-UI-001`, `AT-UI-002`, `AT-UI-003`, `AT-UI-004` | **Verified (Automated); Manual/Device Pending** |
| **FIX-006 / DEV-059** | Live Ops persistence corruption detection (`StoreCorruptionError` -> `503` + health alert, never silently reset), recoverable hub error state, snapshot refresh after verified commits | `src/server/durableStorageConfig.ts`, `src/server/liveOpsStore.ts`, `server.ts`, `src/components/ProgressionHubModal.tsx` | `AT-LO-001`, `AT-LO-002`, `AT-LO-003`, `AT-LO-004`, `AT-LO-005`, `AT-LO-006` | **Verified (Automated); Shared Prod Volume Validation Pending** |
| **FIX-007 / DEV-058** | Guest exclusion & verified signed-in account enforcement across wallet, reward, revive, shop, and Live Ops claim endpoints & client outbox | `src/server/security.ts`, `server.ts`, `src/storage/indexedDb.ts`, `src/components/GameOverModal.tsx` | `AT-RWD-018`, `AT-RWD-019`, `AT-RWD-020` | **Verified (Automated)** |
| **DEV-075** | End-to-end v2.5 mandatory acceptance test suite (`AT-RWD-001..020`, `AT-LO-001..006`, `AT-UI-001..004`) | `tests/v25RewardSettlementAndLiveOps.test.ts` | Full suite in `bun run test` | **Verified (Automated); Isolated Staging Run Pending** |
| **DEV-076 / Sec. 41** | Privacy-minimized reward events (`reward_eligible`, `reward_pending`, `reward_credited`, `reward_rejected`, `reward_retry`, `reward_reconciled`, `wallet_ledger_mismatch`), reconciliation report (`GET /api/ops/reconciliation`), health alerts, and 1x/5x/10x economy simulation (`GET /api/ops/usage`) | `src/server/observability.ts`, `src/config/coinEconomyConfig.ts`, `src/server/rewardSettlementStore.ts`, `server.ts` | Section 41 & DEV-076 suite | **Verified (Automated)** |

---

## 3. Section 43 Open Product-Owner Decisions (Unapproved — Blocks Production Coin Enablement)

Per `FIX-004` and Section 43, the following numeric/policy decisions remain **`illustrative_unapproved`**. In `NODE_ENV=production`, `evaluateProductionCoinIssuanceGate` automatically fails closed and disables coin issuance while preserving free gameplay and verified score submission until an approved production bundle with `approvalStatus: 'approved_production'` and a valid `effectiveDate` is deployed:

1. **Reward amounts**: Final retention coins per qualifying session (illustrative default: `10`) and final milestone reward amounts.
2. **Qualification threshold**: Final minimum verified active duration (illustrative default: `15,000 ms`), minimum verified placement count (illustrative default: `5`), and early top-out policy (illustrative default: `allowEarlyTopOutQualification: false`).
3. **Daily limits**: Final daily retention reward count cap (illustrative: `10`), daily retention coin cap (illustrative: `100`), and combined account-level daily issuance cap (illustrative: `250`).
4. **Eligible modes**: Confirm `marathon`, `sprint`, and `ultra` remain eligible and `zen` remains excluded (`zenCoinEligible: false`).
5. **Reset timezone**: Confirm `Asia/Kolkata` (IST) across retention, streak, Live Ops, and daily mission resets (note: `ms_daily_20_line_mastery` currently retains `UTC` for v1.6 backward compatibility until aligned under PO sign-off).
6. **Stacking policy**: Confirm repeatable retention rewards may stack with independently satisfied milestone rewards subject to the combined daily cap.
7. **Unsettled sessions**: Define pending-intent expiry/retention window and manual support recovery SLA.

---

## 4. Remaining External Release Gates (Section 42)

- **Isolated Staging Execution**: Provision isolated staging backend/Firebase environment and execute `AT-RWD-001..020`, `AT-LO-001..006`, `AT-UI-001..004` against shared staging storage.
- **Physical Device Validation**: Execute offline, reconnect, force-close, retry, and stale-wallet validation on representative Android devices.
- **Product Owner Sign-Off**: Explicit PO approval of Section 43 values and release gate evidence pack before any public release.
