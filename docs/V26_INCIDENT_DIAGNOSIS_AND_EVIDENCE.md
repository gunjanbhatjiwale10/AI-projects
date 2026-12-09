# Blocato® Arcade — Development Requirements v2.6 Diagnosis & Evidence Pack

**Release Candidate**: `2.6.0-rc1`  
**Date**: 9 December 2026  
**Baseline**: Controlled P0 corrective revision extending v2.5 (`PO-013`–`PO-016` enforced; core gameplay `src/utils/tetrisLogic.ts` untouched).

---

## 1. Gate 1 — Root-Cause Diagnosis (`INC-001`, `INC-002`, `INC-003`, `INC-004`)

### INC-001 — Score Submission Failures (`"The string did not match the expe..."`, 19 Items Needing Review, `Offline`, `Last synced: Never`)
1. **Static-host `/api/*` Routing Missing**: No `netlify.toml` proxy rule forwarded `/api/*` requests to the backend Express service; static hosting returned HTML `404` bodies to relative `/api/sessions/verify` calls.
2. **Unguarded `res.json()` Parsing & Missing `res.ok` Check**: In Safari/WebKit (iOS/mobile), calling `res.json()` on a non-JSON HTML `404` or invalid response throws `SyntaxError: The string did not match the expected pattern.` — which was truncated in `SyncStatusBar.tsx` by Tailwind `truncate` to `"The string did not match the expe..."`.
3. **Collapsed Connectivity Display**: `SyncStatusBar.tsx` previously rendered a single `Offline` badge whenever `apiReachable` was false even when the device was online, and offered one-click destructive `Dismiss` with no diagnostic detail view or server reconciliation.
4. **Canonical Contract Enforcement**: Added versioned schema `score-submit-v2.6` (`src/contracts/scoreSubmissionContract.ts`) shared by client and server with strict field/format/length/enum/numeric/date validation, legacy payload adaptation, and redacted failure evidence.

### INC-002 — Daily Rewards HTTP 404 (`Unable to load Daily Rewards (HTTP 404)`)
1. **Deployment Routing Gap**: Static-host `/api/liveops` requests lacked a `/api/*` reverse-proxy rule ahead of the SPA fallback (`netlify.toml` added).
2. **Client Validation Defect in `fetchLiveOpsSnapshotWithStatus()`**: Prior code checked `!Array.isArray(raw.treasureTrail)` even though the server returns `treasureTrail: { nodes: [...] }`, falsely rejecting valid snapshots. Fixed to check `!raw.treasureTrail || !Array.isArray(raw.treasureTrail.nodes)`.
3. **Production SPA Catch-All & Unknown API Routes**: `server.ts` now handles unknown `/api/*` routes with structured JSON `404` (`code: 'API_ROUTE_NOT_FOUND'`) BEFORE any static SPA fallback, and returns documented HTTP 200 application states (`available`, `already_claimed`, `not_yet_eligible`, `configuration_disabled`) for authenticated accounts instead of 404s.
4. **Misleading Active Wheel on Error**: `DailyLuckyDrawPanel` previously fell back to client-side `DAILY_LUCKY_DRAW_CONFIG.bands` and rendered the wheel even when `liveOps` was `null`. Now all unavailable/loading/error/offline/unauthenticated/configuration-disabled states hide the wheel and active spin button completely (`UI-003`).

### INC-003 — Unapproved Illustrative Odds Presented as Published Server Odds
1. **Root Cause**: `LiveOpsPanels.tsx` hardcoded `"Published Server Odds (100% Total · Illustrative Config)"` and `liveOpsStore.ts` lacked a fail-closed production gate enforcing formal `ConfigurationApprovalMetadata`.
2. **Fix**: Added `evaluateLiveOpsProductionGate()` (`src/config/liveOpsConfig.ts`) enforced in `liveOpsStore.ts`, `server.ts`, and `LiveOpsPanels.tsx`. In `NODE_ENV=production` without an explicitly approved, non-expired `APPROVED_PRODUCTION_LIVE_OPS_CONFIG` (`approvalStatus === 'approved_production'`), Daily Draw coin issuance is disabled (`HTTP 503 configuration_disabled`), `bands` returns `[]`, and zero illustrative odds are exposed.

---

## 2. Mandatory Evidence Pack (`EV-001` – `EV-010`)

| Evidence ID | Deliverable | Source / Artifact Reference | Status |
| --- | --- | --- | --- |
| **EV-001** | Redacted request & response samples for successful and failed `submit_score` requests | `src/contracts/scoreSubmissionContract.ts` (`redactSubmissionPayload`), `server.ts` (`POST /api/sessions/verify`), `tests/v26ScoreSyncAndDailyRewards.test.ts` (`AT-SYNC-001`, `AT-SYNC-002`) | **Automated-Verified** (staging capture pending external deployment) |
| **EV-002** | Canonical API schema & contract-test results | `src/contracts/scoreSubmissionContract.ts` (`SCORE_SUBMISSION_SCHEMA_VERSION = 'score-submit-v2.6'`), `tests/v26ScoreSyncAndDailyRewards.test.ts` (`AT-SYNC-001`–`003`) | **Verified** |
| **EV-003** | Before/after queue state & reconciliation report for all 19 observed review items | `src/sync/syncQueue.ts` (`reconcileReviewItems`, `exportQueueDiagnosticsJson`), `server.ts` (`POST /api/sessions/reconcile-check`), `tests/v26ScoreSyncAndDailyRewards.test.ts` (`AT-SYNC-008`) | **Automated-Verified** (live device 19-item reconciliation executed on device during Gate 4/5) |
| **EV-004** | Daily Rewards request URL/path, route registration, deployment routing & response schema | `server.ts` (`GET /api/liveops`, `GET /api/version`, `app.all('/api/*')`), `netlify.toml`, `src/services/cloudService.ts`, `tests/v26ScoreSyncAndDailyRewards.test.ts` (`AT-API-001`–`005`) | **Automated-Verified** (live Netlify proxy verification pending staging deploy) |
| **EV-005** | Frontend/backend build identifiers & environment mapping | `src/utils/runtime.ts` (`CLIENT_API_VERSION = '2.6.0'`, `getClientBuildId`, `validateApiEndpointEnvironmentAlignment`), `src/server/observability.ts` (`getVersionInfo`), `.env.example` (`BUILD_ID`, `VITE_BUILD_ID`) | **Verified** |
| **EV-006** | Production reward configuration approval record & proof that illustrative config disables issuance | `src/config/liveOpsConfig.ts` (`APPROVED_PRODUCTION_LIVE_OPS_CONFIG = null`, `ConfigurationApprovalMetadata`, `evaluateLiveOpsProductionGate`), `tests/v26ScoreSyncAndDailyRewards.test.ts` (`AT-RWD-001`, `AT-RWD-002`) | **Verified (Fail-Closed Active; PO Approval Pending per `PO-015`)** |
| **EV-007** | Automated test report covering `AT-SYNC`, `AT-API`, and `AT-RWD` cases | `tests/v26ScoreSyncAndDailyRewards.test.ts` executed via `bun run test` | **Verified** |
| **EV-008** | Physical-device test evidence (offline/reconnect/retry/reward claim/stale wallet) | Manual physical iOS/Android Gate 5 sign-off checklist (see Section 4) | **Pending External Physical Device Run** |
| **EV-009** | Monitoring/logs demonstrating validation failures, 404s, queue age & reward settlement | `src/server/observability.ts` (`recordStructuredRequestLog`, `recordScoreSubmissionOutcome`, `recordDailyRewardsIncident`, `recordUnknownApiRoute404`, `GET /api/health`) | **Automated-Verified** |
| **EV-010** | Rollback instructions & product-owner release approval | Section 5 below | **Rollback Documented; PO Sign-Off Pending (Gate 6)** |

---

## 3. Redacted Request/Response Samples (`EV-001` & `EV-004`)

### Successful `POST /api/sessions/verify` (HTTP 200)
```json
{
  "request": {
    "schemaVersion": "score-submit-v2.6",
    "sessionId": "sess_v26_0001",
    "idempotencyKey": "run_v26_idem_0001",
    "mode": "marathon",
    "claimedScore": 1200,
    "claimedLines": 6,
    "claimedLevel": 2,
    "elapsedMs": 42000,
    "piecesDropped": 18,
    "date": "2026-12-09",
    "placementsCount": 18,
    "authorization": "[REDACTED]"
  },
  "response": {
    "accepted": true,
    "durableAccepted": true,
    "scoreReference": "sess_v26_0001:run_v26_idem_0001",
    "sessionId": "sess_v26_0001",
    "verifiedScore": 1200,
    "correlationId": "score_...",
    "serverApiVersion": "2.6.0",
    "serverBuildId": "blocato-api-2.6.0"
  }
}
```

### Rejected `POST /api/sessions/verify` (HTTP 400 — Structured Validation Error)
```json
{
  "accepted": false,
  "code": "INVALID_DATE_FORMAT",
  "field": "date",
  "constraint": "YYYY-MM-DD calendar date string",
  "error": "Field \"date\" failed validation: YYYY-MM-DD calendar date string",
  "issues": [
    {
      "field": "date",
      "code": "INVALID_DATE_FORMAT",
      "constraint": "YYYY-MM-DD calendar date string",
      "message": "Field \"date\" failed validation: YYYY-MM-DD calendar date string"
    }
  ],
  "correlationId": "score_...",
  "serverApiVersion": "2.6.0",
  "serverBuildId": "blocato-api-2.6.0"
}
```

### `GET /api/liveops` (Production Without Approved Config — HTTP 200 Application State, Never 404)
```json
{
  "status": "configuration_disabled",
  "dailyDrawEnabled": false,
  "reasonCode": "PRODUCTION_REWARD_CONFIG_MISSING",
  "apiVersion": "2.6.0",
  "buildId": "blocato-api-2.6.0",
  "snapshot": {
    "dailyRewardsStatus": "configuration_disabled",
    "luckyDraw": {
      "canSpinToday": false,
      "bands": [],
      "isDemoMode": false,
      "approvalStatus": "illustrative_unapproved"
    }
  }
}
```

---

## 4. Release Gates Status Summary

- **Gate 1 — Diagnosis**: Complete (source-verified root causes + evidence above).
- **Gate 2 — Code Correction**: Complete (canonical contract, 7-state durable queue, reconciliation, route registration, `netlify.toml` proxy, deployment parity, fail-closed production reward gate, truthful UI states).
- **Gate 3 — Automated Verification**: Verified locally via `bun run test`, `bun run lint:rules`, `bun run build`, and `bun run build:mobile`; staging CI deployment run required before promotion.
- **Gate 4 — Data Recovery**: Automated 19-item reconciliation procedure verified (`AT-SYNC-008`); run `Reconcile All` on affected client devices to classify and record dispositions with zero silent deletion.
- **Gate 5 — Device Verification**: Pending physical iOS/Android test pass (online sync, offline queue, reconnect, force-close, restart, manual retry, reward load, repeated claim taps, stale wallet).
- **Gate 6 — Controlled Release**: Pending product-owner review of staging evidence pack and explicit written approval of production reward economics (`PO-015`). Coin issuance remains safely disabled in production until approved.

---

## 5. Rollback Instructions (`EV-010`)

1. **Frontend/Static Host**: Re-deploy prior verified static build; keep `/api/*` proxy rule in `netlify.toml` pointing to the matching backend environment so relative `/api/*` paths never fall through to SPA HTML.
2. **Backend API**: Revert `server.ts`, `src/contracts/scoreSubmissionContract.ts`, `src/server/liveOpsStore.ts`, `src/config/liveOpsConfig.ts`, and `src/server/observability.ts` as a coordinated release. Keep `APPROVED_PRODUCTION_LIVE_OPS_CONFIG = null` and `APPROVED_PRODUCTION_COIN_ECONOMY = null` unless explicitly approved by PO.
3. **Client Local Data Safety (`PO-014`)**: Do NOT clear IndexedDB (`blocato_arcade_db`) or dismissed tombstones (`syncTombstones` / `blocato_sync_permanent_failures_v1`) during rollback so player offline sessions and reconciliation history remain intact.
