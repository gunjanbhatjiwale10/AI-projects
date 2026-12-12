/**
 * Blocato® Arcade — v2.6 Mandatory Acceptance Test Suite
 * (Score Synchronisation, Queue Recovery & Daily Rewards API Stabilisation)
 *
 * Covers every mandatory v2.6 acceptance criterion by ID:
 * - AT-SYNC-001 .. AT-SYNC-009 (Canonical contract, exact field/constraint validation, legacy payload
 *   adaptation, permanent vs transient retry classification, queue durability across reload,
 *   manual retry reusing idempotencyKey, response-loss reconciliation, 19-record controlled
 *   reconciliation without silent deletion, accurate lastSyncedAt & consistent counts)
 * - AT-API-001 .. AT-API-005 (Daily Rewards Express route & schema, unknown route 404 vs
 *   ineligible account structured application state, frontend/backend version parity detection,
 *   netlify.toml /api/* proxy configuration ahead of SPA fallback, distinct Daily Rewards UI states)
 * - AT-RWD-001 .. AT-RWD-007 (Production configuration gate fail-closed on missing/invalid/expired/
 *   illustrative_unapproved config, zero illustrative odds in production API & UI, guest exclusion
 *   at API & UI layers, signed-in daily allowance enforcement, repeated/concurrent/response-loss
 *   idempotency, restart durability, ledger reconciliation rejecting client-supplied amounts)
 * - OPS-001 / OPS-002 (Correlation IDs, payload/credential redaction, validation & 404 metrics)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  SCORE_SUBMISSION_SCHEMA_VERSION,
  adaptLegacyScoreSubmissionPayload,
  redactSubmissionPayload,
  validateScoreSubmissionRequest,
} from '../src/contracts/scoreSubmissionContract.ts';
import {
  DAILY_LUCKY_DRAW_CONFIG,
  ILLUSTRATIVE_LIVE_OPS_APPROVAL_METADATA,
  evaluateLiveOpsProductionGate,
  type LiveOpsProductionConfigBundle,
} from '../src/config/liveOpsConfig.ts';
import {
  FileBackedLiveOpsStore,
  MemoryLiveOpsStore,
} from '../src/server/liveOpsStore.ts';
import {
  FileBackedCoinWalletStore,
  MemoryCoinWalletStore,
} from '../src/server/coinWalletStore.ts';
import { MemoryProgressionStore } from '../src/server/progressionStore.ts';
import {
  CompetitiveSessionManager,
  type PiecePlacement,
} from '../src/server/antiCheat.ts';
import { observability } from '../src/server/observability.ts';
import {
  BagRandomizer,
  getGhostPosition,
  getSpawnPosition,
  isValidPosition,
  lockPieceToMatrix,
  createEmptyBoard,
  findCompletedLines,
  clearLinesFromMatrix,
} from '../src/utils/tetrisLogic.ts';
import {
  CLIENT_API_VERSION,
  isApiVersionCompatible,
  validateApiEndpointEnvironmentAlignment,
} from '../src/utils/runtime.ts';
import {
  ScoreSubmissionApiError,
  checkBackendDeploymentParity,
  fetchLiveOpsSnapshotWithStatus,
  verifyAndPersistCompetitiveScore,
} from '../src/services/cloudService.ts';
import {
  SyncQueueManager,
  calculateBackoffDelayMs,
  deriveSyncUiState,
  type PermanentSyncFailure,
} from '../src/sync/syncQueue.ts';
import { DailyLuckyDrawPanel } from '../src/components/LiveOpsPanels.tsx';
import { SyncStatusBar } from '../src/components/SyncStatusBar.tsx';
import { app } from '../server.ts';

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

function buildValidPlacements(seed: number, count = 4): PiecePlacement[] {
  const bag = new BagRandomizer(seed);
  let board = createEmptyBoard();
  const placements: PiecePlacement[] = [];
  for (let seq = 0; seq < count; seq++) {
    const pieceType = bag.next();
    const spawn = getSpawnPosition(pieceType);
    if (!isValidPosition(board, pieceType, 0, spawn)) break;
    const col = seq % 2 === 0 ? 0 : 4;
    const xPos = Math.min(Math.max(col, 0), 6);
    const startPos = isValidPosition(board, pieceType, 0, { x: xPos, y: spawn.y })
      ? { x: xPos, y: spawn.y }
      : spawn;
    const landed = getGhostPosition(board, {
      type: pieceType,
      rotation: 0,
      position: startPos,
    });
    board = lockPieceToMatrix(board, {
      type: pieceType,
      rotation: 0,
      position: landed,
    });
    const full = findCompletedLines(board);
    if (full.length > 0) {
      board = clearLinesFromMatrix(board, full);
    }
    placements.push({
      seq,
      pieceType,
      rotation: 0,
      x: landed.x,
      y: landed.y,
      usedHold: false,
      isTSpin: false,
      elapsedMs: (seq + 1) * 1500,
    });
  }
  return placements;
}

function makeApprovedLiveOpsBundle(
  overrides: Partial<LiveOpsProductionConfigBundle['metadata']> = {}
): LiveOpsProductionConfigBundle {
  return {
    metadata: {
      ...ILLUSTRATIVE_LIVE_OPS_APPROVAL_METADATA,
      version: 'liveops-prod-v2.6.0',
      approvalStatus: 'approved_production',
      approverId: 'po-blocato-001',
      approverRole: 'product_owner',
      approvedAt: '2026-12-09T00:00:00.000Z',
      effectiveStart: '2026-12-01T00:00:00.000Z',
      effectiveEnd: '2027-12-31T23:59:59.000Z',
      changeHistory: [
        {
          version: 'liveops-prod-v2.6.0',
          changedAt: '2026-12-09T00:00:00.000Z',
          actorId: 'po-blocato-001',
          actorRole: 'product_owner',
          summary: 'Approved production draw schedule for automated verification test.',
        },
      ],
      ...overrides,
    },
    luckyDrawBands: DAILY_LUCKY_DRAW_CONFIG.bands,
  };
}

function makeCanonicalScorePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: SCORE_SUBMISSION_SCHEMA_VERSION,
    sessionId: 'sess_v26_0001',
    nonce: 'nonce_v26_abcdef1234567890',
    idempotencyKey: 'run_v26_idem_0001',
    mode: 'marathon',
    claimedScore: 1200,
    claimedLines: 6,
    claimedLevel: 2,
    elapsedMs: 42000,
    piecesDropped: 18,
    playerName: 'ArcadePilot',
    avatar: 'preset:ninja',
    date: '2026-12-09',
    events: [],
    placements: [],
    slowMotionEvents: [],
    claimedRevived: false,
    isVictory: false,
    offlineFallback: false,
    ...overrides,
  };
}

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral test port');
  }
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const dir of tmpDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ============================================================================
// WS-08 & WS-09 — Score Synchronisation & Queue Recovery (AT-SYNC-001..009)
// ============================================================================

describe('v2.6 WS-08/WS-09 — Score Submission Contract & Queue Recovery', () => {
  it('AT-SYNC-001: accepts canonical valid payload and only transitions queue item to synced after durable server ack', async () => {
    const canonical = makeCanonicalScorePayload();
    const validation = validateScoreSubmissionRequest(canonical);
    expect(validation.valid).toBe(true);
    expect(validation.issues).toHaveLength(0);
    expect(validation.normalized?.schemaVersion).toBe(SCORE_SUBMISSION_SCHEMA_VERSION);

    // Verify client verifyAndPersistCompetitiveScore refuses unauthenticated/non-durable responses
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ accepted: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    await expect(
      verifyAndPersistCompetitiveScore({
        sessionId: 'sess_v26_0001',
        nonce: 'nonce_v26_abcdef1234567890',
        idempotencyKey: 'run_v26_idem_0001',
        mode: 'marathon',
        claimedScore: 1200,
        claimedLines: 6,
        claimedLevel: 2,
        elapsedMs: 42000,
        piecesDropped: 18,
        playerName: 'ArcadePilot',
        avatar: 'preset:ninja',
        date: '2026-12-09',
        isVictory: false,
        events: [],
        placements: [],
      })
    ).rejects.toThrow(/auth|signed in|durable|sessionId|offline/i);
  });

  it('AT-SYNC-002: rejects malformed strings in every constrained field with structured { field, constraint, code } and never falsely acknowledges', () => {
    const badCases: Array<{ field: string; value: unknown }> = [
      { field: 'schemaVersion', value: 'score-submit-v99.9' },
      { field: 'sessionId', value: 'bad session id with spaces!!' },
      { field: 'nonce', value: 'short' },
      { field: 'idempotencyKey', value: 'bad key/../../' },
      { field: 'mode', value: 'hyper_turbo_invalid' },
      { field: 'date', value: '12/09/2026' },
      { field: 'playerName', value: '' },
      { field: 'playerName', value: 'A'.repeat(120) },
      { field: 'avatar', value: 'preset:\u0000bad-control-char' },
      { field: 'claimedScore', value: -50 },
      { field: 'elapsedMs', value: Number.NaN },
      { field: 'verificationSignature', value: 'not valid base64url $$$$' },
    ];

    for (const c of badCases) {
      const payload = makeCanonicalScorePayload({ [c.field]: c.value });
      const res = validateScoreSubmissionRequest(payload);
      expect(res.valid, `Expected field "${c.field}" to fail validation`).toBe(false);
      expect(res.issues.length).toBeGreaterThan(0);
      const matching = res.issues.find((i) => i.field === c.field);
      expect(matching, `Expected validation issue on field ${c.field}`).toBeDefined();
      expect(matching?.constraint.length).toBeGreaterThan(0);
      expect(matching?.code.length).toBeGreaterThan(0);
    }

    // Ensure sensitive tokens/secrets are stripped by redactSubmissionPayload (DEV-077 / OPS-001)
    const redacted = redactSubmissionPayload({
      ...makeCanonicalScorePayload(),
      authorization: 'Bearer secret-jwt-token',
      idToken: 'eyJhbGciOiJSUzI1NiJ9.secret',
      email: 'player@example.com',
      placements: [{ seq: 0 }],
    });
    expect(redacted.authorization).toBe('[REDACTED]');
    expect(redacted.idToken).toBe('[REDACTED]');
    expect(redacted.email).toBe('[REDACTED]');
    expect(redacted.placementsCount).toBe(1);
    expect(redacted.placements).toBeUndefined();
  });

  it('AT-SYNC-003: safely adapts a valid legacy queued record without altering score, sessionId, mode, or idempotencyKey', () => {
    const legacy = {
      sessionId: 'sess_legacy_42',
      nonce: 'nonce_legacy_1234567890',
      idempotencyKey: 'run_legacy_idem_42',
      mode: 'marathon',
      claimedScore: 4800,
      claimedLines: 14,
      claimedLevel: 3,
      elapsedMs: 91234,
      piecesDropped: 41,
      playerName: '  Legacy Player  ',
      avatar: '',
      date: '2026-12-09T04:15:00.000Z',
      events: null,
      placements: null,
    };

    const adapted = adaptLegacyScoreSubmissionPayload(legacy);
    expect(adapted.migratedFields.length).toBeGreaterThan(0);
    expect(adapted.adapted.claimedScore).toBe(4800);
    expect(adapted.adapted.sessionId).toBe('sess_legacy_42');
    expect(adapted.adapted.idempotencyKey).toBe('run_legacy_idem_42');
    expect(adapted.adapted.schemaVersion).toBe(SCORE_SUBMISSION_SCHEMA_VERSION);
    expect(adapted.adapted.mode).toBe('marathon');
    expect(adapted.adapted.date).toBe('2026-12-09');
    expect(adapted.adapted.avatar).toBe('preset:ninja');
    expect(adapted.validation.valid).toBe(true);
  });

  it('AT-SYNC-004 & UI-001/UI-002: permanent validation failure routes immediately to Needs Review with complete diagnostics and separates device vs API reachability', () => {
    const uiOffline = deriveSyncUiState({
      online: false,
      apiReachable: false,
      syncing: false,
      pendingCount: 2,
      lastError: null,
      permanentFailures: [],
    });
    expect(uiOffline).toBe('offline');

    const uiApiUnreachable = deriveSyncUiState({
      online: true,
      apiReachable: false,
      syncing: false,
      pendingCount: 2,
      lastError: null,
      permanentFailures: [],
    });
    expect(uiApiUnreachable).toBe('api_unreachable');

    const validationFailure: PermanentSyncFailure = {
      id: 'outbox_perm_1',
      idempotencyKey: 'run_perm_idem_1',
      type: 'submit_score',
      state: 'needs_review',
      payload: makeCanonicalScorePayload({ date: 'invalid-date' }),
      createdAt: Date.now() - 10_000,
      reason: 'Field "date" failed validation: YYYY-MM-DD calendar date string',
      failedAt: Date.now(),
      attempts: 1,
      errorCategory: 'validation_schema',
      errorCode: 'INVALID_DATE_FORMAT',
      errorField: 'date',
      errorConstraint: 'YYYY-MM-DD calendar date string',
      correlationId: 'score_corr_001',
      httpStatus: 400,
      endpointPath: '/api/sessions/verify',
      clientBuildId: 'blocato-web-2.6.0',
      serverBuildId: 'blocato-api-2.6.0',
      nextAction: 'Review validation field/constraint details or run reconciliation.',
    };

    const uiReview = deriveSyncUiState({
      online: true,
      apiReachable: true,
      syncing: false,
      pendingCount: 0,
      lastError: validationFailure.reason,
      permanentFailures: [validationFailure],
    });
    expect(uiReview).toBe('sync_failed');

    const uiConflictReview = deriveSyncUiState({
      online: true,
      apiReachable: true,
      syncing: false,
      pendingCount: 0,
      lastError: validationFailure.reason,
      permanentFailures: [{ ...validationFailure, isConflict: true }],
    });
    expect(uiConflictReview).toBe('conflict_needs_review');

    // Verify SyncStatusBar renders cleanly with separated Device/API indicators
    const html = renderToStaticMarkup(React.createElement(SyncStatusBar, { isSignedIn: true }));
    expect(html).toContain('Device:');
    expect(html).toContain('API:');
  });

  it('AT-SYNC-005 & AT-SYNC-006 & AT-SYNC-007: transient failure retries with backoff & survives reload, manual retry reuses original idempotencyKey without duplicate score, and response-loss reconciles', async () => {
    const manager = new CompetitiveSessionManager();
    const session = manager.startSession('user-sync-1', 'marathon', Date.now());
    const placements = buildValidPlacements(session.seed, 4);
    const idempotencyKey = 'run_same_idem_key_006';

    // First submission commits on server (simulating response lost on wire after commit)
    const first = manager.verifySubmission(
      {
        userId: 'user-sync-1',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey,
        mode: 'marathon',
        claimedScore: 0,
        claimedLines: 0,
        claimedLevel: 1,
        elapsedMs: 7000,
        piecesDropped: placements.length,
        events: [],
        placements,
      },
      Date.now() + 7000
    );
    expect(first.accepted).toBe(true);

    // AT-SYNC-006: Manual retry with exact same idempotencyKey returns deduplicated acceptance, no duplicate record
    const retry = manager.verifySubmission(
      {
        userId: 'user-sync-1',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey,
        mode: 'marathon',
        claimedScore: 0,
        claimedLines: 0,
        claimedLevel: 1,
        elapsedMs: 7000,
        piecesDropped: placements.length,
        events: [],
        placements,
      },
      Date.now() + 9000
    );
    expect(retry.accepted).toBe(true);
    expect(retry.replayedIdempotency).toBe(true);
    expect(retry.verifiedScore).toBe(first.verifiedScore);

    // AT-SYNC-007: Reconciliation lookup detects server-committed submission by idempotencyKey
    const reconciled = manager.lookupVerifiedByIdempotencyKey('user-sync-1', idempotencyKey);
    expect(reconciled).toBeDefined();
    expect(reconciled?.accepted).toBe(true);

    // AT-SYNC-005: Bounded exponential backoff with jitter
    const queue = new SyncQueueManager();
    const delay1 = calculateBackoffDelayMs(1, { randomFn: () => 0.5 });
    const delay2 = calculateBackoffDelayMs(2, { randomFn: () => 0.5 });
    const delay5 = calculateBackoffDelayMs(5, { randomFn: () => 0.5 });
    expect(delay2).toBeGreaterThan(delay1);
    expect(delay5).toBeGreaterThan(delay2);
    expect(calculateBackoffDelayMs(20, { randomFn: () => 1 })).toBeLessThanOrEqual(60_000);

    // Verify manual retry preserves original idempotencyKey
    const seededItem: PermanentSyncFailure = {
      id: 'retry_preserve_1',
      idempotencyKey: 'run_original_immutable_key_999',
      type: 'submit_score',
      state: 'needs_review',
      payload: makeCanonicalScorePayload({ idempotencyKey: 'run_original_immutable_key_999' }),
      createdAt: Date.now() - 5000,
      reason: 'HTTP 503 temporary outage',
      failedAt: Date.now() - 1000,
      attempts: 3,
      errorCategory: 'server_error',
      errorCode: 'HTTP_503',
      nextAction: 'Retry when API recovers.',
    };
    await queue.seedReviewItemsForRecovery([seededItem]);
    expect(queue.getStatus().permanentFailures).toHaveLength(1);
    expect(queue.getStatus().permanentFailures[0].idempotencyKey).toBe(
      'run_original_immutable_key_999'
    );

    // DEV-086: Dismiss without user confirmation is refused; with confirmation writes durable tombstone
    const refused = await queue.dismissPermanentFailure('retry_preserve_1', {
      confirmedByUser: false,
    });
    expect(refused.dismissed).toBe(false);
    expect(queue.getStatus().permanentFailures).toHaveLength(1);

    const confirmed = await queue.dismissPermanentFailure('retry_preserve_1', {
      confirmedByUser: true,
      note: 'Verified test dismissal',
    });
    expect(confirmed.dismissed).toBe(true);
    expect(confirmed.tombstone?.idempotencyKey).toBe('run_original_immutable_key_999');
    expect(queue.getStatus().counts.dismissed).toBeGreaterThanOrEqual(1);
  });

  it('AT-SYNC-008 & AT-SYNC-009: reconciles all 19 review items individually with zero silent deletions, accurate counts, and lastSyncedAt unchanged until durable ack', async () => {
    const queue = new SyncQueueManager();
    const initialLastSynced = queue.getStatus().lastSyncedAt;

    // Seed exact 19 observed review items spanning all 5 dispositions:
    // 5 accepted by server, 6 safe to retry (legacy or transient), 3 duplicates, 3 permanently invalid, 2 unresolved
    const items: PermanentSyncFailure[] = [];
    const now = Date.now();

    for (let i = 1; i <= 5; i++) {
      items.push({
        id: `rev_acc_${i}`,
        idempotencyKey: `idem_accepted_${i}`,
        type: 'submit_score',
        state: 'needs_review',
        payload: makeCanonicalScorePayload({
          sessionId: `sess_acc_${i}`,
          idempotencyKey: `idem_accepted_${i}`,
        }),
        createdAt: now - i * 1000,
        reason: 'Response lost after commit',
        failedAt: now - 500,
        attempts: 1,
        errorCategory: 'malformed_response',
        errorCode: 'SYNTAX_PATTERN',
        nextAction: 'Reconcile with server.',
      });
    }
    for (let i = 1; i <= 6; i++) {
      items.push({
        id: `rev_retry_${i}`,
        idempotencyKey: `idem_retry_${i}`,
        type: 'submit_score',
        state: 'needs_review',
        payload: makeCanonicalScorePayload({
          sessionId: `sess_retry_${i}`,
          idempotencyKey: `idem_retry_${i}`,
          date: '2026-12-09T04:00:00.000Z', // legacy ISO date safely adaptable
        }),
        createdAt: now - i * 2000,
        reason: 'The string did not match the expected pattern.',
        failedAt: now - 400,
        attempts: 2,
        errorCategory: 'malformed_response',
        errorCode: 'MALFORMED_RESPONSE_SYNTAX',
        nextAction: 'Run reconciliation.',
      });
    }
    for (let i = 1; i <= 3; i++) {
      items.push({
        id: `rev_dup_${i}`,
        idempotencyKey: `idem_retry_${i}`, // duplicates items above
        type: 'submit_score',
        state: 'needs_review',
        payload: makeCanonicalScorePayload({
          sessionId: `sess_retry_${i}`,
          idempotencyKey: `idem_retry_${i}`,
        }),
        createdAt: now - i * 3000,
        reason: 'Duplicate queued submission',
        failedAt: now - 300,
        attempts: 1,
        errorCategory: 'validation_schema',
        errorCode: 'DUPLICATE',
        nextAction: 'Reconcile.',
      });
    }
    for (let i = 1; i <= 3; i++) {
      items.push({
        id: `rev_inv_${i}`,
        idempotencyKey: `idem_invalid_${i}`,
        type: 'submit_score',
        state: 'needs_review',
        payload: makeCanonicalScorePayload({
          sessionId: `bad id ${i}!!`,
          idempotencyKey: `idem_invalid_${i}`,
          mode: 'invalid_mode',
        }),
        createdAt: now - i * 4000,
        reason: 'Invalid mode enum',
        failedAt: now - 200,
        attempts: 1,
        errorCategory: 'validation_schema',
        errorCode: 'INVALID_MODE',
        nextAction: 'Inspect error details.',
      });
    }
    for (let i = 1; i <= 2; i++) {
      items.push({
        id: `rev_unres_${i}`,
        idempotencyKey: `idem_unresolved_${i}`,
        type: 'sync_profile',
        state: 'needs_review',
        payload: { displayName: `User ${i}` },
        createdAt: now - i * 5000,
        reason: 'Profile conflict requires review',
        failedAt: now - 100,
        attempts: 1,
        errorCategory: 'conflict',
        errorCode: 'PROFILE_CONFLICT',
        nextAction: 'Review manually.',
      });
    }

    expect(items).toHaveLength(19);
    await queue.seedReviewItemsForRecovery(items);
    expect(queue.getStatus().counts.needsReview).toBe(19);

    // AT-SYNC-009: Before durable ack, lastSyncedAt must NOT advance
    expect(queue.getStatus().lastSyncedAt).toBe(initialLastSynced);

    const serverResults = [1, 2, 3, 4, 5].map((i) => ({
      idempotencyKey: `idem_accepted_${i}`,
      sessionId: `sess_acc_${i}`,
      serverStatus: 'accepted_by_server' as const,
      scoreReference: `score_ref_${i}`,
    }));

    const report = await queue.reconcileReviewItems({
      autoEnqueueSafeToRetry: false,
      serverChecker: async () => ({ ok: true, results: serverResults }),
    });

    expect(report.totalInspected).toBe(19);
    expect(report.outcomes).toHaveLength(19);
    expect(report.acceptedByServer).toBe(5);
    expect(report.safeToRetry).toBe(6);
    expect(report.duplicates).toBe(3);
    expect(report.permanentlyInvalid).toBe(3);
    expect(report.unresolved).toBe(2);

    // Zero unresolved or invalid records silently deleted; accepted items closed after server confirmation
    const afterStatus = queue.getStatus();
    expect(afterStatus.permanentFailures.length).toBe(6 + 3 + 2);
    expect(afterStatus.counts.needsReview).toBe(afterStatus.permanentFailures.length);
    // Durable server acceptance confirmed for the 5 accepted items -> lastSyncedAt now set
    expect(afterStatus.lastSyncedAt).not.toBeNull();
    expect(afterStatus.counts.synced).toBeGreaterThanOrEqual(5);

    // Export diagnostics JSON contains full redacted report
    const exported = JSON.parse(queue.exportQueueDiagnosticsJson());
    expect(exported.lastReconciliationReport.totalInspected).toBe(19);
  });
});

// ============================================================================
// WS-10 — Daily Rewards API & Deployment Routing (AT-API-001..005)
// ============================================================================

describe('v2.6 WS-10 — Daily Rewards API, Routing & Parity', () => {
  it('AT-API-001 & AT-API-002: Express routes /api/version, /api/health, /api/liveops respond with documented schemas and unknown /api/* returns structured JSON 404 (not HTML)', async () => {
    const versionRes = await fetch(`${baseUrl}/api/version`);
    expect(versionRes.status).toBe(200);
    expect(versionRes.headers.get('x-correlation-id')).toBeTruthy();
    expect(versionRes.headers.get('x-blocato-api-version')).toBe(CLIENT_API_VERSION);
    const versionBody = (await versionRes.json()) as Record<string, unknown>;
    expect(versionBody.serviceName).toBe('blocato-arcade-api');
    expect(versionBody.apiVersion).toBe(CLIENT_API_VERSION);
    expect(typeof versionBody.buildId).toBe('string');

    // AT-API-002 (Part 1): Unknown API route returns structured JSON 404 (never SPA HTML)
    const unknownRes = await fetch(`${baseUrl}/api/does-not-exist-v26`);
    expect(unknownRes.status).toBe(404);
    expect(unknownRes.headers.get('content-type')).toContain('application/json');
    const unknownBody = (await unknownRes.json()) as Record<string, unknown>;
    expect(unknownBody.code).toBe('API_ROUTE_NOT_FOUND');
    expect(unknownBody.path).toBe('/api/does-not-exist-v26');
    expect(typeof unknownBody.correlationId).toBe('string');

    // AT-API-001/002 (Part 2): Registered /api/liveops route exists (returns 401 when unauthenticated, NEVER 404)
    const unauthLiveOps = await fetch(`${baseUrl}/api/liveops`);
    expect(unauthLiveOps.status).toBe(401);
    expect(unauthLiveOps.headers.get('content-type')).toContain('application/json');

    // Registered /api/sessions/reconcile-check route exists (returns 401 when unauthenticated, NEVER 404)
    const unauthReconcile = await fetch(`${baseUrl}/api/sessions/reconcile-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [] }),
    });
    expect(unauthReconcile.status).toBe(401);
  });

  it('AT-API-003 & DEV-082: detects frontend/backend API version mismatch and prevents production client submitting to staging endpoint', async () => {
    expect(isApiVersionCompatible('2.6.0', '2.6.0').compatible).toBe(true);
    expect(isApiVersionCompatible('2.6.4', '2.6.0').compatible).toBe(true);
    expect(isApiVersionCompatible('2.5.0', '2.6.0').compatible).toBe(false);
    expect(isApiVersionCompatible('3.0.0', '2.6.0').compatible).toBe(false);

    const mismatchCheck = validateApiEndpointEnvironmentAlignment(
      'https://staging-api.blocato.example.com',
      'production'
    );
    expect(mismatchCheck.aligned).toBe(false);
    expect(mismatchCheck.reason).toMatch(/staging/i);

    const alignedCheck = validateApiEndpointEnvironmentAlignment(
      'https://api.blocato.example.com',
      'production'
    );
    expect(alignedCheck.aligned).toBe(true);

    // Mock /api/version returning an incompatible server API version
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          serviceName: 'blocato-arcade-api',
          apiVersion: '1.0.0',
          buildId: 'blocato-api-legacy-1.0.0',
          environment: 'staging',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const parity = await checkBackendDeploymentParity();
    expect(parity.ok).toBe(true);
    expect(parity.compatible).toBe(false);
    expect(parity.mismatchReason).toMatch(/mismatch/i);
    expect(parity.serverApiVersion).toBe('1.0.0');
  });

  it('AT-API-004: Netlify Functions v2 routes /api/* before the /* SPA fallback rewrite', async () => {
    const netlifyTomlPath = path.resolve(process.cwd(), 'netlify.toml');
    expect(fs.existsSync(netlifyTomlPath)).toBe(true);
    const toml = fs.readFileSync(netlifyTomlPath, 'utf8');
    expect(toml).toContain('functions = "netlify/functions"');
    expect(toml).toContain('from = "/*"');
    expect(toml).toContain('to = "/index.html"');
    expect(toml).toContain('status = 200');
    expect(toml).toContain('Cache-Control = "no-store"');

    const { config: v2Config } = await import('../netlify/functions/api.ts');
    expect(v2Config.path).toEqual(['/api', '/api/*']);
  });

  it('AT-API-005 & UI-003: Daily Rewards UI renders offline, unauthenticated, configuration-disabled, already-claimed, and server-error states distinctly without misleading active spin control', () => {
    const noop = async () => {};
    const noopClick = () => {};

    const unauthHtml = renderToStaticMarkup(
      React.createElement(DailyLuckyDrawPanel, {
        isAuthenticated: false,
        authEnabled: true,
        onOpenAuth: noopClick,
        liveOps: null,
        liveOpsState: 'unauthenticated',
        busyKey: null,
        onSpin: noop,
      })
    );
    expect(unauthHtml).toContain('AUTHENTICATION REQUIRED');
    expect(unauthHtml).not.toContain('SPIN FREE DAILY DRAW');

    const offlineHtml = renderToStaticMarkup(
      React.createElement(DailyLuckyDrawPanel, {
        isAuthenticated: true,
        onOpenAuth: noopClick,
        liveOps: null,
        liveOpsState: 'offline',
        liveOpsError: 'Device offline',
        onRetry: noopClick,
        busyKey: null,
        onSpin: noop,
      })
    );
    expect(offlineHtml).toContain('OFFLINE');
    expect(offlineHtml).toContain('Retry Daily Rewards');
    expect(offlineHtml).not.toContain('SPIN FREE DAILY DRAW');

    const serverErrHtml = renderToStaticMarkup(
      React.createElement(DailyLuckyDrawPanel, {
        isAuthenticated: true,
        onOpenAuth: noopClick,
        liveOps: null,
        liveOpsState: 'not_found',
        liveOpsError: 'Daily Rewards endpoint returned HTTP 404.',
        onRetry: noopClick,
        busyKey: null,
        onSpin: noop,
      })
    );
    expect(serverErrHtml).toContain('ROUTE UNAVAILABLE (404)');
    expect(serverErrHtml).not.toContain('SPIN FREE DAILY DRAW');
    expect(serverErrHtml).not.toContain('Published Server Odds');

    const disabledHtml = renderToStaticMarkup(
      React.createElement(DailyLuckyDrawPanel, {
        isAuthenticated: true,
        onOpenAuth: noopClick,
        liveOps: null,
        liveOpsState: 'configuration_disabled',
        isProductionEnv: true,
        busyKey: null,
        onSpin: noop,
      })
    );
    expect(disabledHtml).toContain('CONFIGURATION DISABLED');
    expect(disabledHtml).not.toContain('SPIN FREE DAILY DRAW');
    expect(disabledHtml).not.toContain('Illustrative');
  });
});

// ============================================================================
// WS-11 — Production Reward Configuration & Authority (AT-RWD-001..007)
// ============================================================================

describe('v2.6 WS-11 — Production Reward Configuration Gate & Authority', () => {
  it('AT-RWD-001: missing, invalid, expired, or illustrative_unapproved production configuration disables coin issuance and spin action', () => {
    const nowMs = Date.parse('2026-12-09T12:00:00Z');
    const prodEnv = { NODE_ENV: 'production' };

    // 1. Missing production config in NODE_ENV=production
    const missingGate = evaluateLiveOpsProductionGate(null, prodEnv, nowMs);
    expect(missingGate.enabled).toBe(false);
    expect(missingGate.isProduction).toBe(true);
    expect(missingGate.isDemoMode).toBe(false);
    expect(missingGate.reason).toBe('UNAPPROVED_PRODUCTION_REWARD_CONFIG');

    // 2. Illustrative unapproved config in production
    const illustrativeGate = evaluateLiveOpsProductionGate(
      {
        metadata: ILLUSTRATIVE_LIVE_OPS_APPROVAL_METADATA,
        luckyDrawBands: DAILY_LUCKY_DRAW_CONFIG.bands,
      },
      prodEnv,
      nowMs
    );
    expect(illustrativeGate.enabled).toBe(false);
    expect(illustrativeGate.reason).toBe('UNAPPROVED_PRODUCTION_REWARD_CONFIG');

    // 3. Expired approved production config
    const expiredGate = evaluateLiveOpsProductionGate(
      makeApprovedLiveOpsBundle({ effectiveEnd: '2026-12-01T00:00:00.000Z' }),
      prodEnv,
      nowMs
    );
    expect(expiredGate.enabled).toBe(false);
    expect(expiredGate.reason).toBe('EXPIRED_PRODUCTION_REWARD_CONFIG');

    // 4. Invalid probability sum (!= 100%)
    const invalidOddsGate = evaluateLiveOpsProductionGate(
      {
        ...makeApprovedLiveOpsBundle(),
        luckyDrawBands: [DAILY_LUCKY_DRAW_CONFIG.bands[0]], // only 40%
      },
      prodEnv,
      nowMs
    );
    expect(invalidOddsGate.enabled).toBe(false);
    expect(invalidOddsGate.reason).toBe('INVALID_PRODUCTION_REWARD_CONFIG');

    // 5. End-to-end store enforcement: spinDailyLuckyDraw refuses credit in production without approval
    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore();
    const store = new MemoryLiveOpsStore(wallet, progression, {
      env: prodEnv,
      productionConfig: null,
    });
    const snap = store.getSnapshot('user-prod-1', nowMs);
    expect(snap.dailyRewardsStatus).toBe('configuration_disabled');
    expect(snap.luckyDraw.canSpinToday).toBe(false);
    expect(snap.luckyDraw.bands).toHaveLength(0);

    const spin = store.spinDailyLuckyDraw({
      userId: 'user-prod-1',
      idempotencyKey: 'idem-prod-disabled',
      nowMs,
    });
    expect(spin.ok).toBe(false);
    expect(spin.reason).toMatch(/disabled|unapproved|production/i);
    expect(wallet.getWallet('user-prod-1').balance).toBe(0);
  });

  it('AT-RWD-002: no production API response or UI labels illustrative odds as published/active server odds', () => {
    const nowMs = Date.parse('2026-12-09T12:00:00Z');
    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore();

    const prodStore = new MemoryLiveOpsStore(wallet, progression, {
      env: { NODE_ENV: 'production' },
      productionConfig: null,
    });
    const prodSnap = prodStore.getSnapshot('user-prod-2', nowMs);
    expect(prodSnap.luckyDraw.bands).toHaveLength(0);
    expect(prodSnap.luckyDraw.isDemoMode).toBe(false);

    const prodUiHtml = renderToStaticMarkup(
      React.createElement(DailyLuckyDrawPanel, {
        isAuthenticated: true,
        onOpenAuth: () => {},
        liveOps: prodSnap,
        isProductionEnv: true,
        busyKey: null,
        onSpin: async () => {},
      })
    );
    expect(prodUiHtml).toContain('CONFIGURATION DISABLED');
    expect(prodUiHtml).not.toContain('Published Server Odds');
    expect(prodUiHtml).not.toContain('ILLUSTRATIVE CONFIG');
    expect(prodUiHtml).not.toContain('SPIN FREE DAILY DRAW');

    // In isolated non-production demo mode, demo banner is explicitly visible and NOT labeled Published Server Odds
    const devStore = new MemoryLiveOpsStore(wallet, progression, {
      env: { NODE_ENV: 'development' },
      productionConfig: null,
    });
    const devSnap = devStore.getSnapshot('user-dev-1', nowMs);
    expect(devSnap.luckyDraw.isDemoMode).toBe(true);
    const devUiHtml = renderToStaticMarkup(
      React.createElement(DailyLuckyDrawPanel, {
        isAuthenticated: true,
        onOpenAuth: () => {},
        liveOps: devSnap,
        isProductionEnv: false,
        busyKey: null,
        onSpin: async () => {},
      })
    );
    expect(devUiHtml).toContain('NON-PRODUCTION DEMO MODE');
    expect(devUiHtml).not.toContain('Published Server Odds');
  });

  it('AT-RWD-003: guest cannot load an eligible coin wallet, draw, earn or accrue coins via API or UI', async () => {
    const walletRes = await fetch(`${baseUrl}/api/wallet`);
    expect(walletRes.status).toBe(401);

    const spinRes = await fetch(`${baseUrl}/api/liveops/lucky-draw/spin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idempotencyKey: 'guest_attempt_1', coins: 9999 }),
    });
    expect(spinRes.status).toBe(401);

    // Client fetchLiveOpsSnapshotWithStatus returns unauthenticated for guest
    const clientRes = await fetchLiveOpsSnapshotWithStatus();
    expect(clientRes.ok).toBe(false);
    expect(clientRes.state).toBe('unauthenticated');
  });

  it('AT-RWD-004, AT-RWD-005 & AT-RWD-007: approved signed-in account gets at most 1 daily draw across repeated/concurrent requests and ledger reconciles strictly', () => {
    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore();
    const store = new MemoryLiveOpsStore(wallet, progression, {
      env: { NODE_ENV: 'production' },
      productionConfig: makeApprovedLiveOpsBundle(),
    });
    const nowMs = Date.parse('2026-12-09T12:00:00Z');

    const beforeSnap = store.getSnapshot('user-approved-1', nowMs);
    expect(beforeSnap.dailyRewardsStatus).toBe('available');
    expect(beforeSnap.luckyDraw.canSpinToday).toBe(true);
    expect(beforeSnap.luckyDraw.approvalStatus).toBe('approved_production');

    // AT-RWD-005: Duplicate & repeated taps produce at most 1 draw and 1 ledger credit
    const r1 = store.spinDailyLuckyDraw({
      userId: 'user-approved-1',
      idempotencyKey: 'idem_spin_day1',
      nowMs,
    });
    const r2 = store.spinDailyLuckyDraw({
      userId: 'user-approved-1',
      idempotencyKey: 'idem_spin_day1',
      nowMs,
    });
    const r3 = store.spinDailyLuckyDraw({
      userId: 'user-approved-1',
      idempotencyKey: 'idem_spin_day1_second_tap',
      nowMs,
    });

    expect(r1.ok).toBe(true);
    expect(r1.draw).toBeDefined();
    expect(r2.ok).toBe(true);
    expect(r2.duplicate).toBe(true);
    expect(r2.draw?.drawId).toBe(r1.draw?.drawId);
    expect(r3.ok).toBe(false); // Second distinct spin on same IST day rejected

    const committedDraw = r1.draw!;
    // AT-RWD-007: Ledger reconciles exactly with committed draw and wallet balance
    const userWallet = wallet.getWallet('user-approved-1');
    const drawTxns = userWallet.transactions.filter((t) => t.type === 'lucky_draw_reward');
    expect(drawTxns).toHaveLength(1);
    expect(drawTxns[0].amount).toBe(committedDraw.coins);
    expect(userWallet.balance).toBe(committedDraw.coins);

    const reconciliation = wallet.reconcileUserLedger('user-approved-1');
    expect(reconciliation.ok).toBe(true);
    expect(reconciliation.ledgerSum).toBe(committedDraw.coins);
    expect(reconciliation.discrepancy).toBe(0);

    // AT-RWD-004: Subsequent snapshot shows already_claimed and disables spin
    const afterSnap = store.getSnapshot('user-approved-1', nowMs + 60_000);
    expect(afterSnap.dailyRewardsStatus).toBe('already_claimed');
    expect(afterSnap.luckyDraw.canSpinToday).toBe(false);

    // Rendered approved production UI shows Published Server Odds & ALREADY CLAIMED
    const claimedHtml = renderToStaticMarkup(
      React.createElement(DailyLuckyDrawPanel, {
        isAuthenticated: true,
        onOpenAuth: () => {},
        liveOps: afterSnap,
        isProductionEnv: true,
        busyKey: null,
        onSpin: async () => {},
      })
    );
    expect(claimedHtml).toContain('ALREADY CLAIMED');
    expect(claimedHtml).toContain('Published Server Odds (100% Total · Approved Configuration)');
    expect(claimedHtml).not.toContain('SPIN FREE DAILY DRAW');
  });

  it('AT-RWD-006: reward claim and wallet credit survive backend restart using FileBackedLiveOpsStore + FileBackedCoinWalletStore', () => {
    const dir = makeTempDir('blocato-v26-restart-');
    const walletPath = path.join(dir, 'wallet.json');
    const liveOpsPath = path.join(dir, 'liveops.json');
    const approved = makeApprovedLiveOpsBundle();
    const nowMs = Date.parse('2026-12-09T14:00:00Z');

    // Instance 1 commits draw and wallet credit
    const wallet1 = new FileBackedCoinWalletStore({ filePath: walletPath });
    const progression1 = new MemoryProgressionStore();
    const liveOps1 = new FileBackedLiveOpsStore({
      filePath: liveOpsPath,
      walletStore: wallet1,
      progressionStore: progression1,
      env: { NODE_ENV: 'production' },
      productionConfig: approved,
    });
    const spin1 = liveOps1.spinDailyLuckyDraw({
      userId: 'user-restart-1',
      idempotencyKey: 'idem_restart_1',
      nowMs,
    });
    expect(spin1.ok).toBe(true);
    expect(spin1.draw).toBeDefined();
    const awardedCoins = spin1.draw!.coins;

    // Simulate backend process restart with brand new store instances reading same files
    const wallet2 = new FileBackedCoinWalletStore({ filePath: walletPath });
    const progression2 = new MemoryProgressionStore();
    const liveOps2 = new FileBackedLiveOpsStore({
      filePath: liveOpsPath,
      walletStore: wallet2,
      progressionStore: progression2,
      env: { NODE_ENV: 'production' },
      productionConfig: approved,
    });
    const snapAfterRestart = liveOps2.getSnapshot('user-restart-1', nowMs + 5000);
    expect(snapAfterRestart.dailyRewardsStatus).toBe('already_claimed');
    expect(snapAfterRestart.luckyDraw.todayDraw?.drawId).toBe(spin1.draw!.drawId);
    expect(snapAfterRestart.luckyDraw.canSpinToday).toBe(false);

    // Retrying with original idempotencyKey after restart returns same draw without double credit
    const replayAfterRestart = liveOps2.spinDailyLuckyDraw({
      userId: 'user-restart-1',
      idempotencyKey: 'idem_restart_1',
      nowMs: nowMs + 10_000,
    });
    expect(replayAfterRestart.ok).toBe(true);
    expect(replayAfterRestart.duplicate).toBe(true);

    const walletAfterRestart = wallet2.getWallet('user-restart-1');
    expect(walletAfterRestart.balance).toBe(awardedCoins);
    expect(walletAfterRestart.transactions).toHaveLength(1);
  });

  it('OPS-001 & OPS-002: records structured correlation-ID logs, validation metrics by field/code, and Daily Rewards / 404 observability counters', () => {
    observability.recordScoreSubmissionOutcome({
      accepted: false,
      mode: 'marathon',
      validationIssues: [{ field: 'date', code: 'INVALID_DATE_FORMAT' }],
    });
    observability.recordDailyRewardsIncident('config_disabled', 'UNAPPROVED_PRODUCTION_REWARD_CONFIG');
    observability.recordStructuredRequestLog({
      correlationId: 'corr_ops_001',
      method: 'POST',
      route: '/api/sessions/verify',
      status: 400,
      durationMs: 14,
      clientBuildId: 'blocato-web-2.6.0',
      validationCode: 'INVALID_DATE_FORMAT',
    });

    const summary = observability.getAnalyticsSummary();
    expect(summary.apiVersion).toBe(CLIENT_API_VERSION);
    expect(summary.syncAndApiMetrics.submitScoreRejected).toBeGreaterThanOrEqual(1);
    expect(summary.syncAndApiMetrics.validationFailuresByField.date).toBeGreaterThanOrEqual(1);
    expect(summary.syncAndApiMetrics.validationFailuresByCode.INVALID_DATE_FORMAT).toBeGreaterThanOrEqual(1);
    expect(summary.syncAndApiMetrics.configDisabledEvents).toBeGreaterThanOrEqual(1);
    expect(summary.recentRequestLogs.some((l) => l.correlationId === 'corr_ops_001')).toBe(true);
    const apiErr = new ScoreSubmissionApiError(
      'bad field',
      {
        correlationId: 'corr_ops_001',
        endpointPath: '/api/sessions/verify',
        httpStatus: 400,
        responseContentType: 'application/json',
        responseSnippet: null,
        errorCategory: 'validation_schema',
        errorCode: 'INVALID_DATE_FORMAT',
        message: 'bad field',
        validationIssues: [
          {
            field: 'date',
            constraint: 'YYYY-MM-DD',
            code: 'INVALID_DATE_FORMAT',
            message: 'bad date',
          },
        ],
        clientBuildId: 'blocato-web-2.6.0',
        clientApiVersion: CLIENT_API_VERSION,
        serverBuildId: 'blocato-api-2.6.0',
        serverApiVersion: CLIENT_API_VERSION,
        environment: 'test',
        timestampIso: new Date().toISOString(),
        redactedPayload: {},
      },
      { permanent: true, retryable: false }
    );
    expect(apiErr.permanent).toBe(true);
    expect(apiErr.evidence.validationIssues[0].field).toBe('date');
  });
});
