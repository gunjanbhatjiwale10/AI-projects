/**
 * Blocato® Arcade - Automated Anti-Cheat, Durable Session, Security & Sync Test Suite
 * Covers v1.3 BR-004, BR-005, BR-006, BR-008, BR-010, BR-015 and Table 7 adversarial cases
 * (SEC-A04, SEC-A05, SEC-A06, SEC-A07, SEC-A08, SEC-A09, SEC-A11, SEC-A13).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { describe, it, expect, afterEach } from 'vitest';
import {
  CompetitiveSessionManager,
  recomputeScoreFromEvents,
  replaySeededPlacements,
  signVerificationReceipt,
  verifyReceiptSignature,
  type ClearEvent,
  type PiecePlacement,
} from '../src/server/antiCheat';
import {
  FileBackedDurableSessionStore,
  MemorySessionStore,
} from '../src/server/sessionStore';
import {
  BoundedTtlCache,
  FileBackedRateLimitStore,
  resolvePreviousSessionSigningSecret,
  resolveSessionSigningSecret,
} from '../src/server/security';
import {
  resolveProfileConflict,
  resolveSettingsConflict,
  type CloudProfileSnapshot,
} from '../src/sync/conflictResolution';
import { calculateBackoffDelayMs, isPermanentSyncError } from '../src/sync/syncQueue';
import { executeResumableAccountDeletion } from '../src/services/cloudService';
import {
  BagRandomizer,
  calculateScore,
  clearLinesFromMatrix,
  createEmptyBoard,
  findCompletedLines,
  getGhostPosition,
  getSpawnPosition,
  isValidPosition,
  lockPieceToMatrix,
} from '../src/utils/tetrisLogic';
import type { GameMode, GameSettings } from '../src/types/tetris';

const tempFilesToClean: string[] = [];

function createTempStoreFile(prefix: string): string {
  const filePath = path.join(
    os.tmpdir(),
    `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`
  );
  tempFilesToClean.push(filePath, `${filePath}.lock`);
  return filePath;
}

afterEach(() => {
  while (tempFilesToClean.length > 0) {
    const file = tempFilesToClean.pop();
    if (file && fs.existsSync(file)) {
      try {
        fs.unlinkSync(file);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
});

/**
 * Generates a legitimate grounded placement transcript for a server-issued 7-bag seed.
 */
function buildValidSeededPlacements(
  seed: number,
  mode: GameMode,
  count: number,
  stepMs = 1500
): { placements: PiecePlacement[]; score: number; lines: number; level: number } {
  const bag = new BagRandomizer(seed);
  let board = createEmptyBoard();
  let activeType = bag.next();
  const placements: PiecePlacement[] = [];

  for (let i = 0; i < count; i++) {
    const spawn = getSpawnPosition(activeType);
    const candidateX = Math.max(0, Math.min(6, (i * 2) % 7));
    const startPos = isValidPosition(board, activeType, 0, { x: candidateX, y: spawn.y })
      ? { x: candidateX, y: spawn.y }
      : spawn;
    const ghost = getGhostPosition(board, {
      type: activeType,
      rotation: 0,
      position: startPos,
    });

    placements.push({
      seq: i,
      pieceType: activeType,
      rotation: 0,
      x: ghost.x,
      y: ghost.y,
      usedHold: false,
      isTSpin: false,
      elapsedMs: (i + 1) * stepMs,
    });

    board = lockPieceToMatrix(board, {
      type: activeType,
      rotation: 0,
      position: ghost,
    });
    const completed = findCompletedLines(board);
    if (completed.length > 0) {
      board = clearLinesFromMatrix(board, completed);
    }
    activeType = bag.next();
  }

  const replay = replaySeededPlacements(seed, mode, placements);
  if (!replay.valid) {
    throw new Error(`Test helper produced invalid replay: ${replay.reasonCodes.join(',')}`);
  }
  return {
    placements,
    score: replay.score,
    lines: replay.lines,
    level: replay.level,
  };
}

describe('Anti-Cheat Score Recomputation (line-wipe-v1)', () => {
  it('matches engine calculateScore exactly across 1x-4x wipes, B2B, T-Spin, and combo resets', () => {
    const events: ClearEvent[] = [
      { seq: 0, linesCleared: 1, isTSpin: false, elapsedMs: 3000, piecesSinceLastClear: 2 },
      { seq: 1, linesCleared: 2, isTSpin: false, elapsedMs: 6000, piecesSinceLastClear: 1 },
      { seq: 2, linesCleared: 4, isTSpin: false, elapsedMs: 11000, piecesSinceLastClear: 4 },
      { seq: 3, linesCleared: 4, isTSpin: false, elapsedMs: 16000, piecesSinceLastClear: 1 },
      { seq: 4, linesCleared: 2, isTSpin: true, elapsedMs: 21000, piecesSinceLastClear: 3 },
    ];

    const recomputed = recomputeScoreFromEvents(events, 'marathon');

    let score = 0;
    let lines = 0;
    let level = 1;
    let combo = -1;
    let backToBack = false;

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (i > 0 && ev.piecesSinceLastClear > 1) combo = -1;
      combo += 1;
      const res = calculateScore(ev.linesCleared, level, ev.isTSpin, backToBack, combo);
      score += res.points;
      backToBack = res.isB2B;
      lines += ev.linesCleared;
      level = Math.floor(lines / 10) + 1;
    }

    expect(recomputed.score).toBe(score);
    expect(recomputed.lines).toBe(13);
    expect(recomputed.level).toBe(2);
    expect(recomputed.validSequence).toBe(true);
    expect(recomputed.reasonCodes).toHaveLength(0);
  });

  it('awards 0 points when there are no line wipes (zero drop points)', () => {
    const recomputed = recomputeScoreFromEvents([], 'marathon');
    expect(recomputed.score).toBe(0);
    expect(recomputed.lines).toBe(0);
    expect(recomputed.level).toBe(1);
    expect(recomputed.validSequence).toBe(true);
  });

  it('keeps Zen mode fixed at level 1 regardless of total lines cleared', () => {
    const events: ClearEvent[] = Array.from({ length: 5 }, (_, i) => ({
      seq: i,
      linesCleared: 4 as const,
      isTSpin: false,
      elapsedMs: (i + 1) * 4000,
      piecesSinceLastClear: 2,
    }));
    const recomputed = recomputeScoreFromEvents(events, 'zen');
    expect(recomputed.lines).toBe(20);
    expect(recomputed.level).toBe(1);
  });
});

describe('BR-004 & BR-005: Mandatory Seeded Replay & Durable Session Security (SEC-A04 – SEC-A08, SEC-A13)', () => {
  const t0 = 1_700_000_000_000;

  it('verifies a valid seeded Marathon run and returns an HMAC verification signature', () => {
    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const session = manager.startSession('user_1', 'marathon', t0);
    const sim = buildValidSeededPlacements(session.seed, 'marathon', 6);

    const receipt = manager.verifySubmission(
      {
        userId: 'user_1',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'idem_valid_1',
        mode: 'marathon',
        claimedScore: sim.score,
        claimedLines: sim.lines,
        claimedLevel: sim.level,
        elapsedMs: 12000,
        piecesDropped: sim.placements.length,
        events: [],
        placements: sim.placements,
      },
      t0 + 12000
    );

    expect(receipt.accepted).toBe(true);
    expect(receipt.validationStatus).toBe('verified');
    expect(receipt.replayVerified).toBe(true);
    expect(receipt.verifiedScore).toBe(sim.score);
    expect(receipt.reasonCodes).toHaveLength(0);
    expect(receipt.verificationSignature).toMatch(/^[a-f0-9]{64}$/);
  });

  it('SEC-A04: rejects ranked Marathon, Sprint, and Ultra submissions that omit placements or send empty []', () => {
    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const modes: Array<'marathon' | 'sprint' | 'ultra'> = ['marathon', 'sprint', 'ultra'];

    for (const mode of modes) {
      const s1 = manager.startSession(`user_a04_${mode}_1`, mode, t0);
      const rMissing = manager.verifySubmission(
        {
          userId: `user_a04_${mode}_1`,
          sessionId: s1.sessionId,
          nonce: s1.nonce,
          idempotencyKey: `idem_missing_${mode}`,
          mode,
          claimedScore: 400,
          claimedLines: 4,
          claimedLevel: 1,
          elapsedMs: 15000,
          piecesDropped: 10,
          events: [{ seq: 0, linesCleared: 4, isTSpin: false, elapsedMs: 10000, piecesSinceLastClear: 4 }],
        },
        t0 + 15000
      );
      expect(rMissing.accepted).toBe(false);
      expect(rMissing.validationStatus).toBe('rejected');
      expect(rMissing.reasonCodes).toContain('MISSING_RANKED_PLACEMENTS');

      const s2 = manager.startSession(`user_a04_${mode}_2`, mode, t0);
      const rEmpty = manager.verifySubmission(
        {
          userId: `user_a04_${mode}_2`,
          sessionId: s2.sessionId,
          nonce: s2.nonce,
          idempotencyKey: `idem_empty_${mode}`,
          mode,
          claimedScore: 0,
          claimedLines: 0,
          claimedLevel: 1,
          elapsedMs: 5000,
          piecesDropped: 0,
          events: [],
          placements: [],
        },
        t0 + 5000
      );
      expect(rEmpty.accepted).toBe(false);
      expect(rEmpty.validationStatus).toBe('rejected');
      expect(rEmpty.reasonCodes).toContain('MISSING_RANKED_PLACEMENTS');
    }
  });

  it('SEC-A05: rejects partial/truncated, duplicated, and reordered placement transcripts', () => {
    const manager = new CompetitiveSessionManager(new MemorySessionStore());

    // 1. Reordered seq indices [1, 0]
    const s1 = manager.startSession('user_a05_1', 'marathon', t0);
    const sim1 = buildValidSeededPlacements(s1.seed, 'marathon', 4);
    const reordered = [sim1.placements[1], sim1.placements[0], sim1.placements[2], sim1.placements[3]];
    const rReordered = manager.verifySubmission(
      {
        userId: 'user_a05_1',
        sessionId: s1.sessionId,
        nonce: s1.nonce,
        idempotencyKey: 'idem_a05_reordered',
        mode: 'marathon',
        claimedScore: sim1.score,
        claimedLines: sim1.lines,
        claimedLevel: sim1.level,
        elapsedMs: 9000,
        piecesDropped: 4,
        events: [],
        placements: reordered,
      },
      t0 + 9000
    );
    expect(rReordered.accepted).toBe(false);
    expect(rReordered.validationStatus).toBe('rejected');
    expect(rReordered.reasonCodes).toContain('NON_CONTIGUOUS_PLACEMENT_SEQUENCE');

    // 2. Duplicated placement entry (seq: 0, 0)
    const s2 = manager.startSession('user_a05_2', 'marathon', t0);
    const sim2 = buildValidSeededPlacements(s2.seed, 'marathon', 3);
    const duplicated = [sim2.placements[0], { ...sim2.placements[0] }];
    const rDuplicated = manager.verifySubmission(
      {
        userId: 'user_a05_2',
        sessionId: s2.sessionId,
        nonce: s2.nonce,
        idempotencyKey: 'idem_a05_dup',
        mode: 'marathon',
        claimedScore: 0,
        claimedLines: 0,
        claimedLevel: 1,
        elapsedMs: 5000,
        piecesDropped: 2,
        events: [],
        placements: duplicated,
      },
      t0 + 5000
    );
    expect(rDuplicated.accepted).toBe(false);
    expect(rDuplicated.reasonCodes).toContain('NON_CONTIGUOUS_PLACEMENT_SEQUENCE');

    // 3. Truncated transcript (client claims 10 dropped pieces, only submits 3 placements)
    const s3 = manager.startSession('user_a05_3', 'marathon', t0);
    const sim3 = buildValidSeededPlacements(s3.seed, 'marathon', 3);
    const rTruncated = manager.verifySubmission(
      {
        userId: 'user_a05_3',
        sessionId: s3.sessionId,
        nonce: s3.nonce,
        idempotencyKey: 'idem_a05_trunc',
        mode: 'marathon',
        claimedScore: sim3.score,
        claimedLines: sim3.lines,
        claimedLevel: sim3.level,
        elapsedMs: 8000,
        piecesDropped: 10,
        events: [],
        placements: sim3.placements,
      },
      t0 + 8000
    );
    expect(rTruncated.accepted).toBe(false);
    expect(rTruncated.validationStatus).toBe('rejected');
    expect(rTruncated.reasonCodes).toContain('TRUNCATED_PLACEMENT_TRANSCRIPT');
  });

  it('SEC-A06 & SEC-A07: enforces atomic single-use consumption and idempotency across TWO backend instances sharing durable storage', () => {
    const sharedFile = createTempStoreFile('blocato-dual-instance');
    const instanceA = new CompetitiveSessionManager(new FileBackedDurableSessionStore({ filePath: sharedFile }));
    const instanceB = new CompetitiveSessionManager(new FileBackedDurableSessionStore({ filePath: sharedFile }));

    const session = instanceA.startSession('user_shared', 'marathon', t0);
    const sim = buildValidSeededPlacements(session.seed, 'marathon', 5);

    const payloadA = {
      userId: 'user_shared',
      sessionId: session.sessionId,
      nonce: session.nonce,
      idempotencyKey: 'idem_shared_1',
      mode: 'marathon' as const,
      claimedScore: sim.score,
      claimedLines: sim.lines,
      claimedLevel: sim.level,
      elapsedMs: 10000,
      piecesDropped: sim.placements.length,
      events: [],
      placements: sim.placements,
    };

    // Instance A consumes session
    const first = instanceA.verifySubmission(payloadA, t0 + 10000);
    expect(first.accepted).toBe(true);
    expect(first.validationStatus).toBe('verified');

    // SEC-A07: Instance B retries with the SAME idempotency key -> returns exact original receipt
    const idempotentRetry = instanceB.verifySubmission(payloadA, t0 + 11000);
    expect(idempotentRetry.accepted).toBe(true);
    expect(idempotentRetry.replayedIdempotency).toBe(true);
    expect(idempotentRetry.verificationSignature).toBe(first.verificationSignature);

    // SEC-A06: Instance B submits the SAME session with a DIFFERENT idempotency key -> REJECTED
    const replayAttempt = instanceB.verifySubmission(
      { ...payloadA, idempotencyKey: 'idem_shared_2_replay' },
      t0 + 12000
    );
    expect(replayAttempt.accepted).toBe(false);
    expect(replayAttempt.validationStatus).toBe('rejected');
    expect(replayAttempt.reasonCodes).toContain('SESSION_ALREADY_CONSUMED');
  });

  it('SEC-A08: session state survives backend restart and remains strictly single-use', () => {
    const sharedFile = createTempStoreFile('blocato-restart');
    const beforeRestart = new CompetitiveSessionManager(new FileBackedDurableSessionStore({ filePath: sharedFile }));
    const session = beforeRestart.startSession('user_restart', 'ultra', t0);
    const sim = buildValidSeededPlacements(session.seed, 'ultra', 4);

    // Simulate full backend process restart with fresh manager instance
    const afterRestart = new CompetitiveSessionManager(new FileBackedDurableSessionStore({ filePath: sharedFile }));
    const verified = afterRestart.verifySubmission(
      {
        userId: 'user_restart',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'idem_after_restart_1',
        mode: 'ultra',
        claimedScore: sim.score,
        claimedLines: sim.lines,
        claimedLevel: sim.level,
        elapsedMs: 8000,
        piecesDropped: sim.placements.length,
        events: [],
        placements: sim.placements,
      },
      t0 + 8000
    );
    expect(verified.accepted).toBe(true);
    expect(verified.validationStatus).toBe('verified');

    // Second restart must still know session was consumed
    const afterSecondRestart = new CompetitiveSessionManager(new FileBackedDurableSessionStore({ filePath: sharedFile }));
    const secondUse = afterSecondRestart.verifySubmission(
      {
        userId: 'user_restart',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'idem_after_restart_2',
        mode: 'ultra',
        claimedScore: sim.score,
        claimedLines: sim.lines,
        claimedLevel: sim.level,
        elapsedMs: 8000,
        piecesDropped: sim.placements.length,
        events: [],
        placements: sim.placements,
      },
      t0 + 9000
    );
    expect(secondUse.accepted).toBe(false);
    expect(secondUse.reasonCodes).toContain('SESSION_ALREADY_CONSUMED');
  });

  it('flags client score tampering and enforces server-recomputed authoritative score', () => {
    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const session = manager.startSession('user_4', 'marathon', t0);
    const sim = buildValidSeededPlacements(session.seed, 'marathon', 5);

    const receipt = manager.verifySubmission(
      {
        userId: 'user_4',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'idem_tamper_4',
        mode: 'marathon',
        claimedScore: 9999999,
        claimedLines: sim.lines,
        claimedLevel: sim.level,
        elapsedMs: 9000,
        piecesDropped: sim.placements.length,
        events: [],
        placements: sim.placements,
      },
      t0 + 9000
    );

    expect(receipt.accepted).toBe(true);
    expect(receipt.validationStatus).toBe('flagged');
    expect(receipt.verifiedScore).toBe(sim.score);
    expect(receipt.reasonCodes).toContain('SCORE_MISMATCH_DETECTED');
  });

  it('excludes Zen mode from official verified rankings', () => {
    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const session = manager.startSession('user_5', 'zen', t0);
    const events: ClearEvent[] = [
      { seq: 0, linesCleared: 4, isTSpin: false, elapsedMs: 8000, piecesSinceLastClear: 4 },
    ];

    const receipt = manager.verifySubmission(
      {
        userId: 'user_5',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'idem_zen_5',
        mode: 'zen',
        claimedScore: 400,
        claimedLines: 4,
        claimedLevel: 1,
        elapsedMs: 10000,
        piecesDropped: 6,
        events,
      },
      t0 + 10000
    );

    expect(receipt.accepted).toBe(true);
    expect(receipt.validationStatus).toBe('flagged');
    expect(receipt.reasonCodes).toContain('ZEN_MODE_NON_COMPETITIVE');
  });

  it('SEC-A13: never verifies offline fallback runs as globally verified', () => {
    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const receipt = manager.verifySubmission(
      {
        userId: 'user_offline',
        idempotencyKey: 'idem_offline_1',
        mode: 'marathon',
        claimedScore: 100,
        claimedLines: 1,
        claimedLevel: 1,
        elapsedMs: 5000,
        piecesDropped: 4,
        events: [{ seq: 0, linesCleared: 1, isTSpin: false, elapsedMs: 4000, piecesSinceLastClear: 4 }],
        offlineFallback: true,
      },
      t0 + 5000
    );

    expect(receipt.accepted).toBe(true);
    expect(receipt.validationStatus).toBe('flagged');
    expect(receipt.reasonCodes).toContain('OFFLINE_UNVERIFIED_SESSION');
    expect(receipt.verificationSignature).toBe('flagged_unverified');
  });
});

describe('BR-006 & BR-010: Secret Entropy, Rotation & Shared Rate Limiting (SEC-A09)', () => {
  it('SEC-A09: fails closed on missing, short, or low-entropy production secrets and supports rotation verification', () => {
    expect(() =>
      resolveSessionSigningSecret({ NODE_ENV: 'production', SESSION_SIGNING_SECRET: '' })
    ).toThrow(/SESSION_SIGNING_SECRET/);

    expect(() =>
      resolveSessionSigningSecret({ NODE_ENV: 'production', SESSION_SIGNING_SECRET: 'x'.repeat(64) })
    ).toThrow(/SESSION_SIGNING_SECRET/);

    const oldSecret = 'OldProdSecret_RotationTest_9876543210!@#';
    const newSecret = 'NewProdSecret_RotationTest_1234567890$%^';

    expect(
      resolveSessionSigningSecret({ NODE_ENV: 'production', SESSION_SIGNING_SECRET: newSecret })
    ).toBe(newSecret);
    expect(
      resolvePreviousSessionSigningSecret({
        NODE_ENV: 'production',
        SESSION_SIGNING_SECRET_PREVIOUS: oldSecret,
      })
    ).toBe(oldSecret);

    const payload = {
      userId: 'u_rot',
      sessionId: 'sess_rot',
      mode: 'marathon' as const,
      verifiedScore: 1200,
      lines: 4,
      elapsedMs: 14000,
      rulesetVersion: 'line-wipe-v1',
    };
    const oldSig = signVerificationReceipt(payload, oldSecret);
    expect(
      verifyReceiptSignature(payload, oldSig, { currentSecret: newSecret, previousSecret: oldSecret })
    ).toBe(true);
    expect(
      verifyReceiptSignature(payload, oldSig, { currentSecret: newSecret, previousSecret: null })
    ).toBe(false);
  });

  it('BR-010: shares rate-limit counters across two independent backend instances via FileBackedRateLimitStore', () => {
    const rateFile = createTempStoreFile('blocato-rate-limit');
    const storeA = new FileBackedRateLimitStore(rateFile);
    const storeB = new FileBackedRateLimitStore(rateFile);
    const now = 1_750_000_000_000;

    expect(storeA.consume('sessions_start:uid:u1', 60_000, 2, now).allowed).toBe(true);
    expect(storeB.consume('sessions_start:uid:u1', 60_000, 2, now + 1000).allowed).toBe(true);
    const blocked = storeA.consume('sessions_start:uid:u1', 60_000, 2, now + 2000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(1);
  });

  it('BoundedTtlCache evicts least-recently-used entry when maxEntries is exceeded', () => {
    const cache = new BoundedTtlCache<string>(2, 60000);
    cache.set('a', '1');
    cache.set('b', '2');
    expect(cache.get('a')).toBe('1');
    cache.set('c', '3');
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('1');
    expect(cache.get('c')).toBe('3');
  });
});

describe('BR-008: Resumable Account Deletion Lifecycle (SEC-A11)', () => {
  it('records deletion_requested first and does not claim completion when Auth requires recent login or Firestore fails midway', async () => {
    const order: string[] = [];

    // Case 1: Mid-way Firestore deletion failure -> partial_retry_needed, deleteAuthIdentity NEVER called
    const partial = await executeResumableAccountDeletion({
      async recordDeletionRequested() {
        order.push('record_deletion_requested');
        return true;
      },
      async deleteUserOwnedDocs() {
        order.push('delete_docs');
        return ['profiles/u1'];
      },
      async deleteAuthIdentity() {
        order.push('delete_auth');
      },
    });

    expect(order).toEqual(['record_deletion_requested', 'delete_docs']);
    expect(partial.status).toBe('partial_retry_needed');
    expect(partial.authDeleted).toBe(false);
    expect(partial.deletionRequestedRecorded).toBe(true);
    expect(partial.failedSteps).toContain('profiles/u1');

    // Case 2: Auth requires recent login -> requires_reauth (resumable, never claims completion)
    const reauthNeeded = await executeResumableAccountDeletion({
      async recordDeletionRequested() {
        return true;
      },
      async deleteUserOwnedDocs() {
        return [];
      },
      async deleteAuthIdentity() {
        const err = new Error('Requires recent login') as Error & { code: string };
        err.code = 'auth/requires-recent-login';
        throw err;
      },
    });
    expect(reauthNeeded.status).toBe('requires_reauth');
    expect(reauthNeeded.authDeleted).toBe(false);
    expect(reauthNeeded.deletionRequestedRecorded).toBe(true);

    // Case 3: Resumed retry after reauth succeeds cleanly
    const completed = await executeResumableAccountDeletion({
      async recordDeletionRequested() {
        return true;
      },
      async deleteUserOwnedDocs() {
        return [];
      },
      async deleteAuthIdentity() {
        // Succeeds
      },
    });
    expect(completed.status).toBe('completed');
    expect(completed.authDeleted).toBe(true);
    expect(completed.failedSteps).toEqual([]);
  });
});

describe('BR-015: Conflict Resolution, Jittered Backoff & Permanent Error Classification', () => {
  it('preserves monotonic XP and badge union across concurrent device edits', () => {
    const local: CloudProfileSnapshot = {
      displayName: 'DeviceA',
      avatar: 'preset:ninja',
      title: 'Speed Demon',
      xp: 350,
      badges: ['b1'],
      version: 3,
      updatedAtMs: 2000,
    };

    const remote: CloudProfileSnapshot = {
      displayName: 'DeviceB',
      avatar: 'preset:wizard',
      title: 'Grandmaster',
      xp: 500,
      badges: ['b2'],
      version: 2,
      updatedAtMs: 1500,
    };

    const resolved = resolveProfileConflict(local, remote);
    expect(resolved.winner).toBe('local');
    expect(resolved.merged.displayName).toBe('DeviceA');
    expect(resolved.merged.xp).toBe(500);
    expect([...resolved.merged.badges].sort()).toEqual(['b1', 'b2']);
    expect(resolved.merged.version).toBe(4);
  });

  it('selects higher version or newer timestamp for settings conflicts', () => {
    const baseSettings = { theme: 'neon', soundVolume: 0.5 } as unknown as GameSettings;
    const altSettings = { theme: 'arcade', soundVolume: 0.8 } as unknown as GameSettings;

    const res = resolveSettingsConflict(
      { data: baseSettings, version: 1, updatedAtMs: 1000 },
      { data: altSettings, version: 2, updatedAtMs: 900 }
    );
    expect(res.winner).toBe('remote');
    expect(res.merged.data.theme).toBe('arcade');
    expect(res.merged.version).toBe(2);
    expect(res.conflictDetected).toBe(true);
  });

  it('applies bounded exponential backoff with jitter capped at 60s', () => {
    // Deterministic base (jitterRatio: 0)
    expect(calculateBackoffDelayMs(1, { jitterRatio: 0 })).toBe(2000);
    expect(calculateBackoffDelayMs(2, { jitterRatio: 0 })).toBe(4000);
    expect(calculateBackoffDelayMs(3, { jitterRatio: 0 })).toBe(8000);
    expect(calculateBackoffDelayMs(10, { jitterRatio: 0 })).toBe(60000);

    // Bounded jitter stays within [2000, 60000] and differentiates low vs high rolls
    const lowJitter = calculateBackoffDelayMs(3, { jitterRatio: 0.2, randomFn: () => 0 });
    const highJitter = calculateBackoffDelayMs(3, { jitterRatio: 0.2, randomFn: () => 1 });
    expect(lowJitter).toBe(6400);
    expect(highJitter).toBe(9600);
    expect(calculateBackoffDelayMs(10, { jitterRatio: 0.2, randomFn: () => 1 })).toBe(60000);
  });

  it('distinguishes permanent sync errors from transient network errors', () => {
    expect(isPermanentSyncError(new Error('Missing or insufficient permissions.'))).toBe(true);
    expect(
      isPermanentSyncError(new Error('Remote verification server is not configured in offline-first build.'))
    ).toBe(true);
    expect(isPermanentSyncError(new Error('Failed to fetch'))).toBe(false);
    expect(isPermanentSyncError(new Error('503 Service Unavailable'))).toBe(false);
  });
});
