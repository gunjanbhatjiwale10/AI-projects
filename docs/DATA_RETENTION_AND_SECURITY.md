# Blocato® Arcade — Security Operations, Data Retention & GCP Upgrade Runbook

## 1. Cryptographic Signing Secret & Rotation Policy (BR-006)

- **Production Requirement**: `SESSION_SIGNING_SECRET` is mandatory when `NODE_ENV=production`. Startup fails closed if missing, shorter than 32 characters, or below 10 distinct characters (`SEC-A09`).
- **Generation**: Use a CSPRNG secret (`openssl rand -hex 32`) injected via deployment secret management (never committed to Git).
- **Zero-Downtime Key Rotation**:
  1. Copy the currently active `SESSION_SIGNING_SECRET` into `SESSION_SIGNING_SECRET_PREVIOUS`.
  2. Set a newly generated 64-hex secret in `SESSION_SIGNING_SECRET`.
  3. Roll backend instances: new receipts are signed with `SESSION_SIGNING_SECRET`, while `verifyReceiptSignature()` validates receipts signed with either the active or previous secret using constant-time HMAC comparison.
  4. Active game sessions remain valid until their 2-hour TTL (`SESSION_TTL_MS`), because nonces/seeds are stored in the durable session store (`SESSION_STORE_PATH`) rather than derived from the signing key.
  5. After 24 hours (exceeding both session TTL and idempotency retention), remove `SESSION_SIGNING_SECRET_PREVIOUS`.

---

## 2. Durable Session, Idempotency & Rate-Limit Policies (BR-005, BR-010)

### Session & Idempotency Retention
- **Session TTL**: 2 hours (`SESSION_TTL_MS = 7,200,000 ms`).
- **Consumed-Session Tombstone Grace**: 1 hour after consumption/expiry to guarantee deterministic `SESSION_ALREADY_CONSUMED` replay rejection before pruning.
- **Idempotency Receipt TTL**: 24 hours (`IDEMPOTENCY_TTL_MS = 86,400,000 ms`), capped at `4,000` entries (oldest pruned first).
- **Storage Backend**: `FileBackedDurableSessionStore` (exclusive lockfile + atomic temp-file rename) configured via `SESSION_STORE_PATH`. For horizontally scaled stateless containers without a shared POSIX volume, swap the `DurableSessionStore` implementation for Redis or Firestore Admin SDK (after upgrading off Starter Tier).

### Endpoint Rate Limits & Proxy Identity
- Express `trust proxy` is explicitly configured via `TRUST_PROXY` (default `1` hop). Raw `X-Forwarded-For` headers are never parsed directly.
- Multi-instance shared counters are enabled by setting `RATE_LIMIT_STORE_PATH` (or enforcing identical quotas at an API gateway/Cloud Armor).

| Endpoint | Auth | Window | Max Requests | Identity Key |
| --- | --- | --- | --- | --- |
| `POST /api/sessions/start` | Firebase ID Token (`requireAuth`) | 60s | 30 | Verified `uid` |
| `POST /api/sessions/verify` | Firebase ID Token (`requireAuth`) | 60s | 30 | Verified `uid` |
| `GET /api/cricket/*` | Public | 60s | 60 | Proxy-aware `req.ip` |
| `POST /api/ai-voice`, `/api/ai-melody`, `/api/ai-avatar` | Public | 60s | 20 | Proxy-aware `req.ip` |

### Firebase App Check Evaluation
- App Check is **deferred** until Firebase project `steam-tine-083d0` is upgraded to a user-owned GCP project and registered with reCAPTCHA Enterprise (Web/PWA), Play Integrity (Android), and App Attest (iOS), preventing accidental lockout of sideloaded testing builds.

---

## 3. Account Deletion & Data Retention Policy (BR-008, Table 8)

### Resumable Deletion Lifecycle
1. **Mark `deletion_requested`**: `/users/{uid}` is updated with `accountStatus: 'deletion_requested'` and `phoneNumber: ''` before any destructive deletes.
2. **Delete Personal & Profile Data**: `/profiles/{uid}`, `/users/{uid}/private/settings`, `/users/{uid}/private/daily_challenge`, and `/users/{uid}/private/cricketPreferences` are deleted. Any failure aborts completion and returns `partial_retry_needed`.
3. **Delete Auth Identity**: `deleteUser(fbUser)` removes the Firebase Authentication credential. If Firebase throws `auth/requires-recent-login`, the UI retains the dialog and returns `requires_reauth` without marking completion so the user can reauthenticate and resume cleanly.

### Retention Policy for Immutable / Shared Records
| Data Category | Policy on Account Deletion | Rationale |
| --- | --- | --- |
| Public Profile (`/profiles/{uid}`) | **Deleted immediately** | Contains user display name, avatar, title, and country preference. |
| Private Settings & Cricket Preferences (`/users/{uid}/private/*`) | **Deleted immediately** | User-specific private configuration. |
| Account Record (`/users/{uid}`) | **PII stripped (`phoneNumber: ''`); marked `deletion_requested` / `deleted`** | Prevents deleted-account reactivation and preserves audit trail until full backend purge. |
| Verified Competitive Scores (`/scores/*`) | **Retained anonymized post-GCP-upgrade (displayName replaced with `"Deleted Player"`, avatar reset to `"preset:ninja"`, `userId` anonymized)** | Preserves historical global leaderboard fairness without exposing personal identity; requires server-side Admin SDK purge job after GCP upgrade. |
| Guest Migration & Security Audit Logs (`/users/{uid}/migrations/*`, structured stdout logs) | **Retained 90 days for anti-abuse/integrity auditing, then purged via scheduled backend job** | Prevents replay abuse and satisfies operational auditability. |

---

## 4. Upgrading `steam-tine-083d0` Off Starter Tier to Complete Server-Authoritative Gates (`BR-002`, `BR-003`, `BR-007`, `BR-008`)

Because `steam-tine-083d0` is currently a **Google-hosted Starter Tier Firebase project** (no Cloud Billing / no IAM), `firebase-admin` can only verify ID tokens (`verifyIdToken`) and cannot write to Firestore or call Auth Admin APIs (`deleteUser`, `setCustomUserClaims`) without failing with `7 PERMISSION_DENIED`.

### Upgrade Steps
1. Review Google Cloud Starter Tier upgrade documentation: https://docs.cloud.google.com/docs/starter-tier
2. Claim / upgrade the project to a user-owned GCP project with Cloud Billing enabled: https://console.cloud.google.com/welcome
3. Grant the backend service account:
   - `roles/datastore.user` (server-side Firestore reads/writes)
   - `roles/firebaseauth.admin` (server-side Auth deletion & custom admin claims)

### Post-Upgrade Lockdown Checklist
1. **BR-002 (Official Score Authority)**: Persist verified scores from `POST /api/sessions/verify` via `firebase-admin` Firestore, remove client `setDoc(doc(db, 'scores', ...))`, and set `allow create: if false;` on `/scores/{scoreId}` in `firestore.rules`.
2. **BR-003 (XP & Badge Authority)**: Add an authenticated backend progression endpoint validating qualifying runs/daily challenges via `firebase-admin`, and tighten `/profiles/{userId}` `allow update` in `firestore.rules` to prohibit client changes to `xp` and `badges`.
3. **BR-007 (Custom-Claim Admin Roles)**: Grant admin claims via `admin.auth().setCustomUserClaims(uid, { admin: true })` in a trusted ops script, and remove any hard-coded admin email fallback from `firestore.rules`.
4. **BR-008 (Full Server-Side Deletion)**: Add `POST /api/account/delete` using `firebase-admin` to anonymize `/scores/*`, delete `/users/{uid}/migrations/*`, mark `/users/{uid}` `deleted`, and revoke/delete Firebase Auth identity atomically.
5. **Re-run Emulator Suite**: Update `tests/firestore.emulator.test.ts` to assert `assertFails` on client official score creates (`SEC-A01`) and client XP/badge increments (`SEC-A03`), then deploy `firestore.rules`.
