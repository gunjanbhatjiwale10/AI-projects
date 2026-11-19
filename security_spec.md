# Blocato® Arcade — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **PII Isolation**: `/users/{userId}` holds `email` and optional `phoneNumber`. Only the authenticated owner (`request.auth.uid == userId`) or a verified admin (`isAdmin()`) may read or write `/users/{userId}`. No blanket `isSignedIn()` reads or `list` queries exist on `/users`.
2. **Self-Assigned Role Prevention**: On `/users/{userId}` creation, `role` MUST equal `'player'`. Non-admins cannot mutate `role` on update.
3. **Terminal Account Deletion Lock**: Once `/users/{userId}.accountStatus == 'deleted'`, no non-admin updates are permitted.
4. **Master Gate Subcollection Integrity**: `/users/{userId}/private/{docId}` and `/users/{userId}/migrations/{migrationId}` require parent `/users/{userId}` to exist via `exists()` and strictly enforce `request.auth.uid == userId`.
5. **Immutable Guest Migration Idempotency**: `/users/{userId}/migrations/{migrationId}` is create-once (`update` and `delete` denied) to guarantee idempotent migration tracking.
6. **Public Profile Without PII**: `/profiles/{userId}` never stores email or phone; writes enforce `isValidProfile(incoming())`, exact allowed keys (`hasAll` + `hasOnly`), `userId == request.auth.uid`, immutable `createdAt`/`userId`, server timestamp `updatedAt == request.time`, and bounded string/array lengths.
7. **Competitive Leaderboard Integrity**:
   - `/scores/{scoreId}` is immutable for non-admins after creation (`update`, `delete` restricted to `isAdmin()`).
   - `zen` mode scores can NEVER have `validationStatus == 'verified'`.
   - `verified` scores MUST carry a 64-character hex `verificationSignature` produced by `/api/sessions/verify`.
   - `allow list` on `/scores` enforces `resource.data.validationStatus == 'verified' && resource.data.mode in ['marathon', 'sprint', 'ultra']` OR `resource.data.userId == request.auth.uid` OR `isAdmin()`.
8. **Server Temporal Integrity**: All `createdAt` and `updatedAt` fields must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-User PII Read**: User B attempts `get(/users/userA)` -> `PERMISSION_DENIED`.
2. **Self-Assigned Admin Role**: User A creates `/users/userA` with `{ role: "admin" }` -> `PERMISSION_DENIED`.
3. **Shadow Field Injection on Profile**: User A writes `/profiles/userA` with extra key `{ isVerifiedAdmin: true }` -> `PERMISSION_DENIED`.
4. **Identity Spoofing on Score**: User A creates `/scores/s1` with `{ userId: "userB" }` -> `PERMISSION_DENIED`.
5. **Zen Mode Official Promotion**: User A creates `/scores/s2` with `{ mode: "zen", validationStatus: "verified" }` -> `PERMISSION_DENIED`.
6. **Forged Verification Signature**: User A creates `/scores/s3` with `{ validationStatus: "verified", verificationSignature: "fake" }` -> `PERMISSION_DENIED`.
7. **Score Post-Creation Tampering**: User A attempts `update(/scores/s1, { verifiedScore: 9999999 })` -> `PERMISSION_DENIED`.
8. **Client-Spoofed Timestamp**: User A creates `/profiles/userA` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> `PERMISSION_DENIED`.
9. **ID Poisoning**: User A writes `/scores/${"a".repeat(200)}` or `/scores/bad$id!` -> `PERMISSION_DENIED`.
10. **Array Exhaustion**: User A updates `/profiles/userA` with `badges` array of length 50 (> 20) -> `PERMISSION_DENIED`.
11. **Terminal State Bypass**: User A updates `/users/userA` after `accountStatus == "deleted"` -> `PERMISSION_DENIED`.
12. **Unverified Admin Email Spoof**: Request with admin email token where `email_verified == false` attempts admin read/delete -> `PERMISSION_DENIED`.
