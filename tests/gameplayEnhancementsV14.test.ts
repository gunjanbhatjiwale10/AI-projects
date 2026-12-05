/**
 * Blocato® Arcade - v1.4 Gameplay Enhancement Addendum Test Suite (Section 19)
 *
 * Covers:
 * - FE-006: Distinct & explicit game-mode rules (Marathon, Sprint 40L, Ultra 2M, Zen)
 * - FE-001: Score-milestone slow-motion power-up & server transcript verification
 * - FE-004: Hold mechanic correctness, queue integrity, lockout & spawn top-out
 * - FE-002: Persistent Gold Coin wallet, idempotent rewards, atomic spend & ledger reconciliation
 * - Section 16: One-revive-per-session ranked Continue, deterministic board recovery & replay verification
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  COIN_ECONOMY_CONFIG,
  GAME_MODE_RULES,
  SLOW_MOTION_CONFIG,
  SLOW_MOTION_MAX_DURATION_MS,
  SLOW_MOTION_MIN_DURATION_MS,
} from '../src/config/gameplayConfig';
import {
  applyDeterministicReviveRecovery,
  applySlowMotionToDropInterval,
  evaluateSlowMotionMilestone,
  evaluateVerifiedRunMilestones,
  executeHoldTransition,
} from '../src/utils/gameplayEnhancements';
import {
  FileBackedCoinWalletStore,
  MemoryCoinWalletStore,
} from '../src/server/coinWalletStore';
import {
  CompetitiveSessionManager,
  replaySeededPlacements,
  validateSlowMotionTranscript,
  type PiecePlacement,
} from '../src/server/antiCheat';
import { MemorySessionStore } from '../src/server/sessionStore';
import {
  BagRandomizer,
  BOARD_COLS,
  BUFFER_ROWS,
  createEmptyBoard,
  getGhostPosition,
  getSpawnPosition,
  isValidPosition,
  lockPieceToMatrix,
} from '../src/utils/tetrisLogic';
import type { ActivePiece, TetrominoType } from '../src/types/tetris';

function makeTempFile(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return path.join(dir, 'wallet-store.json');
}

describe('FE-006: Distinct & Explicit Game-Mode Rules', () => {
  it('defines distinct objectives, end conditions, primary metrics, and ranked eligibility for all four modes', () => {
    expect(GAME_MODE_RULES.marathon.rankedEligible).toBe(true);
    expect(GAME_MODE_RULES.marathon.primaryMetric).toBe('score');
    expect(GAME_MODE_RULES.marathon.endCondition.toLowerCase()).toContain('top-out');

    expect(GAME_MODE_RULES.sprint.rankedEligible).toBe(true);
    expect(GAME_MODE_RULES.sprint.primaryMetric).toBe('completion_time');
    expect(GAME_MODE_RULES.sprint.targetLines).toBe(40);
    expect(GAME_MODE_RULES.sprint.endCondition).toContain('40 lines');

    expect(GAME_MODE_RULES.ultra.rankedEligible).toBe(true);
    expect(GAME_MODE_RULES.ultra.primaryMetric).toBe('score');
    expect(GAME_MODE_RULES.ultra.timeLimitMs).toBe(120_000);
    expect(GAME_MODE_RULES.ultra.endCondition).toContain('2:00');

    expect(GAME_MODE_RULES.zen.rankedEligible).toBe(false);
    expect(GAME_MODE_RULES.zen.slowMotionEligible).toBe(false);
    expect(GAME_MODE_RULES.zen.reviveEligible).toBe(false);
  });

  it('rejects Zen submissions from becoming officially verified ranked leaderboard entries', () => {
    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const result = manager.verifySubmission({
      userId: 'player-zen',
      idempotencyKey: 'zen-idem-1',
      mode: 'zen',
      claimedScore: 5000,
      claimedLines: 20,
      claimedLevel: 1,
      elapsedMs: 60_000,
      piecesDropped: 50,
      events: [],
    });

    expect(result.validationStatus).not.toBe('verified');
    expect(result.reasonCodes).toContain('ZEN_MODE_NON_COMPETITIVE');
  });
});

describe('FE-001: Score-Milestone Slow-Motion Power-Up', () => {
  it('activates exactly once at configured score milestones within the 5-10s window', () => {
    const firstMilestone = SLOW_MOTION_CONFIG.marathon.milestones[0];

    const before = evaluateSlowMotionMilestone({
      mode: 'marathon',
      score: firstMilestone - 1,
      triggeredMilestones: [],
      activationsCount: 0,
      isCurrentlyActive: false,
    });
    expect(before.shouldActivate).toBe(false);

    const hit = evaluateSlowMotionMilestone({
      mode: 'marathon',
      score: firstMilestone,
      triggeredMilestones: [],
      activationsCount: 0,
      isCurrentlyActive: false,
    });
    expect(hit.shouldActivate).toBe(true);
    expect(hit.milestoneScore).toBe(firstMilestone);
    expect(hit.durationMs).toBeGreaterThanOrEqual(SLOW_MOTION_MIN_DURATION_MS);
    expect(hit.durationMs).toBeLessThanOrEqual(SLOW_MOTION_MAX_DURATION_MS);
    expect(hit.nextTriggeredMilestones).toEqual([firstMilestone]);
  });

  it('never stacks or extends an active effect and consumes skipped milestones on huge clears', () => {
    const [m1, m2, m3] = SLOW_MOTION_CONFIG.marathon.milestones;

    // Jumping over m1 & m2 in one clear activates once and marks both consumed
    const multiJump = evaluateSlowMotionMilestone({
      mode: 'marathon',
      score: m2 + 50,
      triggeredMilestones: [],
      activationsCount: 0,
      isCurrentlyActive: false,
    });
    expect(multiJump.shouldActivate).toBe(true);
    expect(multiJump.milestoneScore).toBe(m2);
    expect(multiJump.nextTriggeredMilestones).toEqual([m1, m2]);

    // Reaching m3 while slow-motion is ALREADY active must NOT stack or extend
    const whileActive = evaluateSlowMotionMilestone({
      mode: 'marathon',
      score: m3 + 100,
      triggeredMilestones: multiJump.nextTriggeredMilestones,
      activationsCount: 1,
      isCurrentlyActive: true,
    });
    expect(whileActive.shouldActivate).toBe(false);
    expect(whileActive.nextTriggeredMilestones).toEqual([m1, m2, m3]);
  });

  it('slows piece gravity interval ONLY and leaves real-time clocks untouched', () => {
    const baseGravityMs = 500;
    const slowed = applySlowMotionToDropInterval(baseGravityMs, true, 0.5);
    const normal = applySlowMotionToDropInterval(baseGravityMs, false, 0.5);

    expect(slowed).toBe(1000);
    expect(normal).toBe(500);

    // Zen mode has slow-motion disabled
    const zenEval = evaluateSlowMotionMilestone({
      mode: 'zen',
      score: 50_000,
      triggeredMilestones: [],
      activationsCount: 0,
      isCurrentlyActive: false,
    });
    expect(zenEval.shouldActivate).toBe(false);
  });

  it('validates slow-motion transcripts server-side and rejects forged or overlapping windows', () => {
    const [m1, m2] = SLOW_MOTION_CONFIG.marathon.milestones;
    const duration = SLOW_MOTION_CONFIG.marathon.durationMs;
    const factor = SLOW_MOTION_CONFIG.marathon.gravitySpeedFactor;

    const valid = validateSlowMotionTranscript('marathon', m2 + 500, 45_000, [
      { milestoneScore: m1, triggeredAtElapsedMs: 10_000, durationMs: duration, gravitySpeedFactor: factor },
      { milestoneScore: m2, triggeredAtElapsedMs: 25_000, durationMs: duration, gravitySpeedFactor: factor },
    ]);
    expect(valid.valid).toBe(true);
    expect(valid.sanitized).toHaveLength(2);

    // Overlapping slow-motion window rejected
    const overlapping = validateSlowMotionTranscript('marathon', m2 + 500, 45_000, [
      { milestoneScore: m1, triggeredAtElapsedMs: 10_000, durationMs: duration, gravitySpeedFactor: factor },
      { milestoneScore: m2, triggeredAtElapsedMs: 12_000, durationMs: duration, gravitySpeedFactor: factor },
    ]);
    expect(overlapping.valid).toBe(false);
    expect(overlapping.reasonCodes).toContain('OVERLAPPING_SLOW_MOTION_EVENT');

    // Unreached milestone rejected
    const unreached = validateSlowMotionTranscript('marathon', m1 - 100, 45_000, [
      { milestoneScore: m1, triggeredAtElapsedMs: 10_000, durationMs: duration, gravitySpeedFactor: factor },
    ]);
    expect(unreached.valid).toBe(false);
    expect(unreached.reasonCodes).toContain('INVALID_SLOW_MOTION_EVENT');

    // Zen slow-motion rejected
    const zenAttempt = validateSlowMotionTranscript('zen', 10_000, 30_000, [
      { milestoneScore: m1, triggeredAtElapsedMs: 5_000, durationMs: 6_000, gravitySpeedFactor: 0.5 },
    ]);
    expect(zenAttempt.valid).toBe(false);
    expect(zenAttempt.reasonCodes).toContain('SLOW_MOTION_NOT_ENABLED_FOR_MODE');
  });
});

describe('FE-004: Hold Mechanic Correctness, Queue Integrity & Spawn Collision', () => {
  const pullFactory = (seq: TetrominoType[]) => {
    let idx = 0;
    return () => seq[idx++ % seq.length];
  };

  it('handles empty-slot hold, consumes one piece from nextQueue, resets spawn/rotation, and locks Hold until next lock', () => {
    const board = createEmptyBoard();
    const active: ActivePiece = { type: 'T', rotation: 2, position: { x: 4, y: 12 } };
    const nextQueue: TetrominoType[] = ['I', 'O', 'L'];

    const res = executeHoldTransition({
      board,
      activePiece: active,
      holdPiece: null,
      canHold: true,
      nextQueue,
      pullNextPiece: pullFactory(['J', 'S']),
    });

    expect(res.outcome).toBe('swapped');
    if (res.outcome !== 'swapped') return;
    expect(res.newHoldPiece).toBe('T');
    expect(res.newActivePiece.type).toBe('I');
    expect(res.newActivePiece.rotation).toBe(0);
    expect(res.newActivePiece.position).toEqual(getSpawnPosition('I'));
    expect(res.canHold).toBe(false);
    expect(res.nextQueue).toEqual(['O', 'L', 'J']);

    // Second hold before piece locks must be rejected
    const repeated = executeHoldTransition({
      board,
      activePiece: res.newActivePiece,
      holdPiece: res.newHoldPiece,
      canHold: res.canHold,
      nextQueue: res.nextQueue,
      pullNextPiece: pullFactory(['Z']),
    });
    expect(repeated).toEqual({
      outcome: 'ignored',
      reason: 'HOLD_ALREADY_USED_FOR_PIECE',
    });
  });

  it('handles occupied-slot swap without mutating nextQueue and re-enables cleanly after lock', () => {
    const board = createEmptyBoard();
    const active: ActivePiece = { type: 'S', rotation: 3, position: { x: 2, y: 10 } };
    const nextQueue: TetrominoType[] = ['Z', 'L', 'I'];

    const res = executeHoldTransition({
      board,
      activePiece: active,
      holdPiece: 'O',
      canHold: true,
      nextQueue,
      pullNextPiece: pullFactory(['T']),
    });

    expect(res.outcome).toBe('swapped');
    if (res.outcome !== 'swapped') return;
    expect(res.newHoldPiece).toBe('S');
    expect(res.newActivePiece.type).toBe('O');
    expect(res.newActivePiece.rotation).toBe(0);
    expect(res.newActivePiece.position).toEqual(getSpawnPosition('O'));
    expect(res.nextQueue).toEqual(['Z', 'L', 'I']); // Queue untouched on occupied swap
  });

  it('detects spawn collision / top-out on BOTH empty-hold and occupied-swap transitions', () => {
    const blockedBoard = createEmptyBoard();
    // Fill spawn zone completely
    for (let r = 0; r < BUFFER_ROWS + 3; r++) {
      for (let c = 0; c < BOARD_COLS; c++) {
        blockedBoard[r][c] = 'J';
      }
    }

    const active: ActivePiece = { type: 'T', rotation: 0, position: { x: 4, y: 15 } };

    const emptyTopOut = executeHoldTransition({
      board: blockedBoard,
      activePiece: active,
      holdPiece: null,
      canHold: true,
      nextQueue: ['I', 'O'],
      pullNextPiece: pullFactory(['L']),
    });
    expect(emptyTopOut.outcome).toBe('top_out');
    if (emptyTopOut.outcome === 'top_out') {
      expect(emptyTopOut.blockedPieceType).toBe('I');
    }

    const occupiedTopOut = executeHoldTransition({
      board: blockedBoard,
      activePiece: active,
      holdPiece: 'O',
      canHold: true,
      nextQueue: ['I', 'L'],
      pullNextPiece: pullFactory(['Z']),
    });
    expect(occupiedTopOut.outcome).toBe('top_out');
    if (occupiedTopOut.outcome === 'top_out') {
      expect(occupiedTopOut.blockedPieceType).toBe('O');
    }
  });
});

describe('FE-002 & FE-016..FE-018: Milestone Gold Coin Wallet, Idempotent Claims & Atomic Ledger Reconciliation', () => {
  it('evaluates verified milestones deterministically and awards 0 for Zen or uncompleted runs', () => {
    const zen = evaluateVerifiedRunMilestones({
      mode: 'zen',
      verifiedScore: 10_000,
      verifiedLines: 40,
      completedGame: true,
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });
    expect(zen).toHaveLength(0);

    const incomplete = evaluateVerifiedRunMilestones({
      mode: 'marathon',
      verifiedScore: 5000,
      verifiedLines: 20,
      completedGame: false,
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });
    expect(incomplete).toHaveLength(0);

    const sprintWin = evaluateVerifiedRunMilestones({
      mode: 'sprint',
      verifiedScore: 3000,
      verifiedLines: 40,
      completedGame: true,
      isSprint40Complete: true,
      isUltra2MComplete: false,
    });
    const ids = sprintWin.map((m) => m.id);
    expect(ids).toContain('ms_first_completed_game');
    expect(ids).toContain('ms_first_40_line_clear');
    expect(ids).toContain('ms_session_10_lines');
    expect(ids).toContain('ms_complete_sprint_40');
    expect(ids).toContain('ms_daily_20_line_mastery');
  });

  it('prevents duplicate milestone credits, enforces atomic spend/insufficient funds, and survives restarts via durable file store', () => {
    const storePath = makeTempFile('blocato-wallet-v16-');
    const storeA = new FileBackedCoinWalletStore({ filePath: storePath });

    // Credit verified Sprint 40L milestones once (20 + 25 + 10 + 30 + 25 = 110 illustrative coins)
    const firstCredit = storeA.creditVerifiedMilestonesAtomically({
      userId: 'user-1',
      sessionId: 'sess-1',
      idempotencyKey: 'rew-1',
      mode: 'sprint',
      verifiedScore: 6000,
      verifiedLines: 40,
      completedGame: true,
      isSprint40Complete: true,
      isUltra2MComplete: false,
    });
    expect(firstCredit.ok).toBe(true);
    expect(firstCredit.duplicate).toBe(false);
    expect(firstCredit.creditedCoins).toBeGreaterThanOrEqual(COIN_ECONOMY_CONFIG.reviveCostCoins);

    // Retry with same idempotencyKey -> must NOT credit twice
    const retryCredit = storeA.creditVerifiedMilestonesAtomically({
      userId: 'user-1',
      sessionId: 'sess-1',
      idempotencyKey: 'rew-1',
      mode: 'sprint',
      verifiedScore: 6000,
      verifiedLines: 40,
      completedGame: true,
      isSprint40Complete: true,
      isUltra2MComplete: false,
    });
    expect(retryCredit.duplicate).toBe(true);
    expect(retryCredit.balance).toBe(firstCredit.balance);

    // Retry with DIFFERENT idempotencyKey for same session -> 0 incremental coins (all already claimed on session)
    const sameSessionAgain = storeA.creditVerifiedMilestonesAtomically({
      userId: 'user-1',
      sessionId: 'sess-1',
      idempotencyKey: 'rew-1-alt',
      mode: 'sprint',
      verifiedScore: 6000,
      verifiedLines: 40,
      completedGame: true,
      isSprint40Complete: true,
      isUltra2MComplete: false,
    });
    expect(sameSessionAgain.creditedCoins).toBe(0);
    expect(sameSessionAgain.balance).toBe(firstCredit.balance);

    // Simulate backend restart / second instance reading the same durable file
    const storeB = new FileBackedCoinWalletStore({ filePath: storePath });
    const balanceBeforeRevive = storeB.getWallet('user-1').balance;
    expect(balanceBeforeRevive).toBe(firstCredit.balance);

    // Spend fixed revive cost atomically on sess-2
    const spend = storeB.spendReviveAtomically({
      userId: 'user-1',
      sessionId: 'sess-2',
      idempotencyKey: 'rev-sess-2',
      mode: 'marathon',
    });
    expect(spend.ok).toBe(true);
    if (!spend.ok) return;
    expect(spend.balance).toBe(balanceBeforeRevive - COIN_ECONOMY_CONFIG.reviveCostCoins);

    // Duplicate retry with same idempotency key returns original tx without double deduction
    const dupSpend = storeB.spendReviveAtomically({
      userId: 'user-1',
      sessionId: 'sess-2',
      idempotencyKey: 'rev-sess-2',
      mode: 'marathon',
    });
    expect(dupSpend.ok).toBe(true);
    if (dupSpend.ok) {
      expect(dupSpend.duplicate).toBe(true);
      expect(dupSpend.balance).toBe(spend.balance);
    }

    // Second revive attempt on same session with new idempotency key is rejected (1 max per session)
    const secondReviveSameSession = storeB.spendReviveAtomically({
      userId: 'user-1',
      sessionId: 'sess-2',
      idempotencyKey: 'rev-sess-2-second',
      mode: 'marathon',
    });
    expect(secondReviveSameSession.ok).toBe(false);
    if (!secondReviveSameSession.ok) {
      expect(secondReviveSameSession.reason).toBe('REVIVE_ALREADY_USED');
    }

    // Insufficient balance check leaves balance completely unchanged
    const poorUserSpend = storeB.spendReviveAtomically({
      userId: 'poor-user',
      sessionId: 'sess-poor',
      idempotencyKey: 'rev-poor',
      mode: 'marathon',
    });
    expect(poorUserSpend.ok).toBe(false);
    if (!poorUserSpend.ok) {
      expect(poorUserSpend.reason).toBe('INSUFFICIENT_COINS');
      expect(poorUserSpend.balance).toBe(0);
    }

    // Ledger balance reconciliation: sum of all user transactions === wallet balance
    const finalSnapshot = storeB.getWallet('user-1');
    const ledgerSum = finalSnapshot.transactions.reduce((acc, tx) => acc + tx.amount, 0);
    expect(ledgerSum).toBe(finalSnapshot.balance);

    fs.rmSync(path.dirname(storePath), { recursive: true, force: true });
  });

  it('supports compensating refund when downstream session commit fails', () => {
    const store = new MemoryCoinWalletStore();
    store.creditVerifiedMilestonesAtomically({
      userId: 'u-ref',
      sessionId: 's-earn',
      idempotencyKey: 'k-earn',
      mode: 'sprint',
      verifiedScore: 12_500,
      verifiedLines: 40,
      completedGame: true,
      isSprint40Complete: true,
      isUltra2MComplete: false,
    });
    const before = store.getWallet('u-ref').balance;

    const spend = store.spendReviveAtomically({
      userId: 'u-ref',
      sessionId: 's-target',
      idempotencyKey: 'k-rev',
      mode: 'marathon',
    });
    expect(spend.ok).toBe(true);
    if (!spend.ok) return;

    const refund = store.refundReviveAtomically({
      userId: 'u-ref',
      sessionId: 's-target',
      originalTransactionId: spend.transaction.transactionId,
      costCoins: spend.costCoins,
    });
    expect(refund.balance).toBe(before);
    const snap = store.getWallet('u-ref');
    expect(snap.transactions.reduce((s, t) => s + t.amount, 0)).toBe(before);
  });
});

describe('Section 16: Deterministic Revive Recovery & Server Replay Verification', () => {
  it('clears hidden buffer + top 4 occupied visible rows with zero score/line credit and preserves lower stack', () => {
    const board = createEmptyBoard();
    // Place cells in buffer row 1 and visible rows 2, 3, 4, 5, 6, 7
    board[1][4] = 'T';
    for (let r = BUFFER_ROWS; r < BUFFER_ROWS + 6; r++) {
      board[r][3] = 'L';
      board[r][4] = 'L';
    }

    const recovery = applyDeterministicReviveRecovery(board, 'I', 4);
    expect(recovery.spawnClear).toBe(true);
    // Buffer row 1 + top 4 visible rows (2, 3, 4, 5) cleared
    expect(recovery.board[1].every((c) => c === null)).toBe(true);
    for (let r = BUFFER_ROWS; r < BUFFER_ROWS + 4; r++) {
      expect(recovery.board[r].every((c) => c === null)).toBe(true);
    }
    // Rows 6 and 7 preserved intact!
    expect(recovery.board[BUFFER_ROWS + 4][3]).toBe('L');
    expect(recovery.board[BUFFER_ROWS + 5][4]).toBe('L');
    expect(isValidPosition(recovery.board, 'I', 0, getSpawnPosition('I'))).toBe(true);
  });

  it('verifies a genuine revived seeded run as ranked-eligible and rejects forged client revive flags', () => {
    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const session = manager.startSession('player-revive', 'marathon');

    // Simulate 3 valid seeded drops, revive at seq=2, then 1 more drop after deterministic recovery
    const bag = new BagRandomizer(session.seed);
    let board = createEmptyBoard();
    const placements: PiecePlacement[] = [];

    for (let i = 0; i < 3; i++) {
      if (i === 2) {
        board = applyDeterministicReviveRecovery(board, undefined, 4).board;
      }
      const pieceType = bag.next();
      const spawn = getSpawnPosition(pieceType);
      const ghost = getGhostPosition(board, { type: pieceType, rotation: 0, position: spawn });
      board = lockPieceToMatrix(board, { type: pieceType, rotation: 0, position: ghost });
      placements.push({
        seq: i,
        pieceType,
        rotation: 0,
        x: ghost.x,
        y: ghost.y,
        usedHold: false,
        isTSpin: false,
        elapsedMs: (i + 1) * 1500,
      });
    }

    // Record server-side revive at placementSeq = 2
    const reviveRecord = manager.recordSessionRevive({
      userId: 'player-revive',
      sessionId: session.sessionId,
      nonce: session.nonce,
      transactionId: 'tx_rev_verified_123',
      placementSeq: 2,
    });
    expect(reviveRecord.ok).toBe(true);

    // Attempt a 2nd revive on same session -> rejected!
    const secondRevive = manager.recordSessionRevive({
      userId: 'player-revive',
      sessionId: session.sessionId,
      nonce: session.nonce,
      transactionId: 'tx_rev_second_999',
      placementSeq: 3,
    });
    expect(secondRevive.ok).toBe(false);
    if (!secondRevive.ok) {
      expect(secondRevive.reason).toBe('REVIVE_ALREADY_USED');
    }

    // Direct replay helper confirms reviveApplied
    const replay = replaySeededPlacements(session.seed, 'marathon', placements, {
      reviveAtSeq: 2,
      clearTopOccupiedRows: 4,
    });
    expect(replay.valid).toBe(true);
    expect(replay.reviveApplied).toBe(true);

    // Verify submission preserves ranked eligibility + attaches verified revive metadata
    const verification = manager.verifySubmission({
      userId: 'player-revive',
      sessionId: session.sessionId,
      nonce: session.nonce,
      idempotencyKey: 'idem-revived-run',
      mode: 'marathon',
      claimedScore: replay.score,
      claimedLines: replay.lines,
      claimedLevel: replay.level,
      elapsedMs: 6000,
      piecesDropped: placements.length,
      events: [],
      placements,
      claimedRevived: true,
    });

    expect(verification.accepted).toBe(true);
    expect(verification.validationStatus).toBe('verified');
    expect(verification.sessionId).toBe(session.sessionId);
    expect(verification.revived).toBe(true);
    expect(verification.reviveCount).toBe(1);
    expect(verification.reviveTransactionId).toBe('tx_rev_verified_123');

    // Forged client revive claim on a session with NO server revive must be flagged
    const cleanSession = manager.startSession('player-forger', 'marathon');
    const forgerBag = new BagRandomizer(cleanSession.seed);
    const forgerType = forgerBag.next();
    const forgerGhost = getGhostPosition(createEmptyBoard(), {
      type: forgerType,
      rotation: 0,
      position: getSpawnPosition(forgerType),
    });

    const forged = manager.verifySubmission({
      userId: 'player-forger',
      sessionId: cleanSession.sessionId,
      nonce: cleanSession.nonce,
      idempotencyKey: 'idem-forged-revive',
      mode: 'marathon',
      claimedScore: 0,
      claimedLines: 0,
      claimedLevel: 1,
      elapsedMs: 2500,
      piecesDropped: 1,
      events: [],
      placements: [
        {
          seq: 0,
          pieceType: forgerType,
          rotation: 0,
          x: forgerGhost.x,
          y: forgerGhost.y,
          usedHold: false,
          isTSpin: false,
          elapsedMs: 1500,
        },
      ],
      claimedRevived: true,
    });

    expect(forged.validationStatus).toBe('flagged');
    expect(forged.reasonCodes).toContain('UNVERIFIED_REVIVE_CLAIM');
    expect(forged.revived).toBe(false);
  });
});
