/**
 * Blocato® Arcade - Automated Tests for Sprints 1–4
 * Covers anti-cheat score recomputation, single-use session verification,
 * replay protection, idempotency, bounded TTL cache, conflict resolution, and backoff math.
 */

import { describe, it, expect } from 'vitest';
import {
  CompetitiveSessionManager,
  recomputeScoreFromEvents,
  type ClearEvent,
} from '../src/server/antiCheat';
import { BoundedTtlCache } from '../src/server/security';
import {
  resolveProfileConflict,
  resolveSettingsConflict,
  type CloudProfileSnapshot,
} from '../src/sync/conflictResolution';
import { calculateBackoffDelayMs } from '../src/sync/syncQueue';
import { calculateScore } from '../src/utils/tetrisLogic';
import type { GameSettings } from '../src/types/tetris';

describe('Sprint 4: Anti-Cheat Score Recomputation (line-wipe-v1)', () => {
  it('matches engine calculateScore exactly across 1x-4x wipes, B2B, T-Spin, and combo resets', () => {
    const events: ClearEvent[] = [
      { seq: 0, linesCleared: 1, isTSpin: false, elapsedMs: 3000, piecesSinceLastClear: 2 },
      { seq: 1, linesCleared: 2, isTSpin: false, elapsedMs: 6000, piecesSinceLastClear: 1 }, // combo 1
      { seq: 2, linesCleared: 4, isTSpin: false, elapsedMs: 11000, piecesSinceLastClear: 4 }, // combo reset, starts B2B
      { seq: 3, linesCleared: 4, isTSpin: false, elapsedMs: 16000, piecesSinceLastClear: 1 }, // combo 1 + B2B 4x
      { seq: 4, linesCleared: 2, isTSpin: true, elapsedMs: 21000, piecesSinceLastClear: 3 }, // combo reset, T-Spin double + B2B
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

describe('Sprint 4: CompetitiveSessionManager (Single-Use Nonce & Verification)', () => {
  const manager = new CompetitiveSessionManager();
  const t0 = 1_700_000_000_000;

  it('verifies a valid Marathon run and returns an HMAC verification signature', () => {
    const session = manager.startSession('user_1', 'marathon', t0);
    const events: ClearEvent[] = [
      { seq: 0, linesCleared: 1, isTSpin: false, elapsedMs: 4000, piecesSinceLastClear: 2 },
      { seq: 1, linesCleared: 4, isTSpin: false, elapsedMs: 12000, piecesSinceLastClear: 3 },
    ];
    const expected = recomputeScoreFromEvents(events, 'marathon');

    const receipt = manager.verifySubmission(
      {
        userId: 'user_1',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'idem_valid_1',
        mode: 'marathon',
        claimedScore: expected.score,
        claimedLines: expected.lines,
        claimedLevel: expected.level,
        elapsedMs: 15000,
        piecesDropped: 10,
        events,
      },
      t0 + 15000
    );

    expect(receipt.accepted).toBe(true);
    expect(receipt.validationStatus).toBe('verified');
    expect(receipt.verifiedScore).toBe(expected.score);
    expect(receipt.reasonCodes).toHaveLength(0);
    expect(receipt.verificationSignature).toMatch(/^[a-f0-9]{64}$/);
  });

  it('returns cached receipt on idempotent retry without double-consuming', () => {
    const session = manager.startSession('user_2', 'marathon', t0);
    const events: ClearEvent[] = [
      { seq: 0, linesCleared: 2, isTSpin: false, elapsedMs: 5000, piecesSinceLastClear: 2 },
    ];
    const expected = recomputeScoreFromEvents(events, 'marathon');

    const payload = {
      userId: 'user_2',
      sessionId: session.sessionId,
      nonce: session.nonce,
      idempotencyKey: 'idem_retry_2',
      mode: 'marathon' as const,
      claimedScore: expected.score,
      claimedLines: expected.lines,
      claimedLevel: expected.level,
      elapsedMs: 8000,
      piecesDropped: 6,
      events,
    };

    const first = manager.verifySubmission(payload, t0 + 8000);
    const second = manager.verifySubmission(payload, t0 + 9000);

    expect(first.accepted).toBe(true);
    expect(second.accepted).toBe(true);
    expect(second.replayedIdempotency).toBe(true);
    expect(second.verificationSignature).toBe(first.verificationSignature);
  });

  it('rejects replay attack when a second submission reuses a consumed session with a new idempotency key', () => {
    const session = manager.startSession('user_3', 'marathon', t0);
    const events: ClearEvent[] = [
      { seq: 0, linesCleared: 1, isTSpin: false, elapsedMs: 3000, piecesSinceLastClear: 2 },
    ];
    const expected = recomputeScoreFromEvents(events, 'marathon');

    const first = manager.verifySubmission(
      {
        userId: 'user_3',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'idem_replay_a',
        mode: 'marathon',
        claimedScore: expected.score,
        claimedLines: expected.lines,
        claimedLevel: expected.level,
        elapsedMs: 5000,
        piecesDropped: 4,
        events,
      },
      t0 + 5000
    );
    expect(first.accepted).toBe(true);

    const replay = manager.verifySubmission(
      {
        userId: 'user_3',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'idem_replay_b',
        mode: 'marathon',
        claimedScore: expected.score,
        claimedLines: expected.lines,
        claimedLevel: expected.level,
        elapsedMs: 5000,
        piecesDropped: 4,
        events,
      },
      t0 + 6000
    );
    expect(replay.accepted).toBe(false);
    expect(replay.validationStatus).toBe('rejected');
    expect(replay.reasonCodes).toContain('SESSION_ALREADY_CONSUMED');
  });

  it('flags client score tampering and enforces server-recomputed score', () => {
    const session = manager.startSession('user_4', 'marathon', t0);
    const events: ClearEvent[] = [
      { seq: 0, linesCleared: 1, isTSpin: false, elapsedMs: 4000, piecesSinceLastClear: 2 },
    ];

    const receipt = manager.verifySubmission(
      {
        userId: 'user_4',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'idem_tamper_4',
        mode: 'marathon',
        claimedScore: 9999999,
        claimedLines: 1,
        claimedLevel: 1,
        elapsedMs: 6000,
        piecesDropped: 5,
        events,
      },
      t0 + 6000
    );

    expect(receipt.accepted).toBe(true);
    expect(receipt.validationStatus).toBe('flagged');
    expect(receipt.verifiedScore).toBe(100); // 1x single at level 1
    expect(receipt.reasonCodes).toContain('SCORE_MISMATCH_DETECTED');
  });

  it('excludes Zen mode from official verified rankings', () => {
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

  it('flags implausibly fast Sprint 40L completion (< 12s)', () => {
    const session = manager.startSession('user_6', 'sprint', t0);
    const events: ClearEvent[] = Array.from({ length: 10 }, (_, i) => ({
      seq: i,
      linesCleared: 4 as const,
      isTSpin: false,
      elapsedMs: (i + 1) * 500,
      piecesSinceLastClear: 2,
    }));
    const expected = recomputeScoreFromEvents(events, 'sprint');

    const receipt = manager.verifySubmission(
      {
        userId: 'user_6',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'idem_sprint_fast_6',
        mode: 'sprint',
        claimedScore: expected.score,
        claimedLines: expected.lines,
        claimedLevel: expected.level,
        elapsedMs: 5000,
        piecesDropped: 40,
        events,
      },
      t0 + 5000
    );

    expect(receipt.accepted).toBe(true);
    expect(receipt.validationStatus).toBe('flagged');
    expect(receipt.reasonCodes).toContain('IMPLAUSIBLE_SPRINT_TIME');
  });
});

describe('Sprint 1: BoundedTtlCache (LRU + TTL)', () => {
  it('evicts least-recently-used entry when maxEntries is exceeded', () => {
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

describe('Sprint 3: Multi-Device Conflict Resolution & Sync Backoff', () => {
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

  it('caps exponential retry backoff cleanly at 60s', () => {
    expect(calculateBackoffDelayMs(1)).toBe(2000);
    expect(calculateBackoffDelayMs(2)).toBe(4000);
    expect(calculateBackoffDelayMs(3)).toBe(8000);
    expect(calculateBackoffDelayMs(10)).toBe(60000);
  });
});
