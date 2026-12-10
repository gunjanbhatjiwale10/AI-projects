/**
 * Blocato® Arcade - v1.6 Free-to-Play Milestone Coin Economy Test Suite
 *
 * Covers:
 * - FE-015: Free-to-play policy (no paid coins, subscriptions, ads, or pay-to-win)
 * - FE-016: Milestone-based coin earning; client-submitted score alone NEVER awards coins
 * - FE-017: One-time account milestones, once-per-session repeatable caps, daily UTC caps & resets
 * - FE-018: Server replay verification, atomic ledger reconciliation, cross-restart durability
 * - FE-019: Strict separation of illustrative balancing config vs approved production config
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  ACTIVE_COIN_ECONOMY_CONFIG,
  APPROVED_PRODUCTION_COIN_ECONOMY,
  FREE_TO_PLAY_POLICY,
  ILLUSTRATIVE_COIN_ECONOMY_BUNDLE,
  ILLUSTRATIVE_MILESTONE_CATALOGUE,
} from '../src/config/coinEconomyConfig';
import {
  FileBackedCoinWalletStore,
  MemoryCoinWalletStore,
} from '../src/server/coinWalletStore';
import { verifyAndCreditMilestoneReward } from '../src/server/milestoneRewardService';
import {
  CompetitiveSessionManager,
  type PiecePlacement,
} from '../src/server/antiCheat';
import { MemorySessionStore } from '../src/server/sessionStore';
import {
  BagRandomizer,
  createEmptyBoard,
  getGhostPosition,
  getSpawnPosition,
  lockPieceToMatrix,
} from '../src/utils/tetrisLogic';

function buildValidSeededPlacements(seed: number, count: number): PiecePlacement[] {
  const bag = new BagRandomizer(seed);
  let board = createEmptyBoard();
  const placements: PiecePlacement[] = [];

  for (let i = 0; i < count; i++) {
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
      elapsedMs: (i + 1) * 1200,
    });
  }

  return placements;
}

describe('FE-015 & FE-019: Free-to-Play Policy & Illustrative vs Production Config Separation', () => {
  it('enforces free-to-play policy with zero paid coins, subscriptions, ads, or pay-to-win perks', () => {
    expect(FREE_TO_PLAY_POLICY.allCoreModesFree).toBe(true);
    expect(FREE_TO_PLAY_POLICY.paidCoinPurchasesEnabled).toBe(false);
    expect(FREE_TO_PLAY_POLICY.subscriptionsEnabled).toBe(false);
    expect(FREE_TO_PLAY_POLICY.adBasedCoinRewardsEnabled).toBe(false);
    expect(FREE_TO_PLAY_POLICY.payToWinAdvantagesEnabled).toBe(false);
  });

  it('keeps illustrative balancing values explicitly separate from approved production configuration', () => {
    expect(APPROVED_PRODUCTION_COIN_ECONOMY).not.toBeNull();
    expect(APPROVED_PRODUCTION_COIN_ECONOMY?.approvalStatus).toBe('approved_production');
    expect(APPROVED_PRODUCTION_COIN_ECONOMY?.effectiveDate).toBeTruthy();
    expect(APPROVED_PRODUCTION_COIN_ECONOMY?.defaultResetTimezone).toBe('Asia/Kolkata');
    expect(ILLUSTRATIVE_COIN_ECONOMY_BUNDLE.approvalStatus).toBe('illustrative_unapproved');
    expect(ACTIVE_COIN_ECONOMY_CONFIG.approvalStatus).toBe('approved_production');
    expect(ILLUSTRATIVE_MILESTONE_CATALOGUE.length).toBeGreaterThanOrEqual(5);

    // Every milestone defines reward class, frequency, cap, reset timezone, and eligible modes
    for (const ms of ACTIVE_COIN_ECONOMY_CONFIG.milestones) {
      expect(['one_time_account', 'repeatable_gameplay']).toContain(ms.rewardClass);
      expect(['once_per_account', 'once_per_session', 'once_per_day']).toContain(ms.frequency);
      expect(ms.maxClaimsPerPeriod).toBeGreaterThanOrEqual(1);
      expect(ms.resetTimezone).toBe('Asia/Kolkata');
      expect(ms.eligibleModes.length).toBeGreaterThan(0);
    }
  });
});

describe('FE-016 & FE-018: Server Replay Verification Required Before Crediting Milestone Coins', () => {
  it('rejects coin claims that omit placements or submit tampered transcripts (score alone is never sufficient)', () => {
    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const wallet = new MemoryCoinWalletStore();
    const session = manager.startSession('player-fraud', 'marathon');

    // 1. Missing placements transcript -> 422 REPLAY_VERIFICATION_REQUIRED_FOR_COINS, 0 balance
    const missingPlacements = verifyAndCreditMilestoneReward(
      {
        userId: 'player-fraud',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'claim-no-placements',
        mode: 'marathon',
        elapsedMs: 30_000,
        placements: [],
      },
      { sessionManager: manager, walletStore: wallet }
    );
    expect(missingPlacements.ok).toBe(false);
    if (!missingPlacements.ok) {
      expect(missingPlacements.statusCode).toBe(422);
      expect(missingPlacements.reason).toBe('REPLAY_VERIFICATION_REQUIRED_FOR_COINS');
    }
    expect(wallet.getWallet('player-fraud').balance).toBe(0);

    // 2. Tampered piece type / invalid sequence -> 422 rejected, 0 balance
    const valid = buildValidSeededPlacements(session.seed, 2);
    const tampered: PiecePlacement[] = [
      { ...valid[0], pieceType: valid[0].pieceType === 'I' ? 'O' : 'I' },
      valid[1],
    ];
    const tamperedRes = verifyAndCreditMilestoneReward(
      {
        userId: 'player-fraud',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'claim-tampered',
        mode: 'marathon',
        elapsedMs: 10_000,
        placements: tampered,
      },
      { sessionManager: manager, walletStore: wallet }
    );
    expect(tamperedRes.ok).toBe(false);
    if (!tamperedRes.ok) {
      expect(tamperedRes.statusCode).toBe(422);
      expect(tamperedRes.reason).toBe('REPLAY_VERIFICATION_REQUIRED_FOR_COINS');
    }
    expect(wallet.getWallet('player-fraud').balance).toBe(0);

    // 3. Cross-user hijacking attempt -> 403 SESSION_OWNER_MISMATCH
    const hijackRes = verifyAndCreditMilestoneReward(
      {
        userId: 'attacker-uid',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'claim-hijack',
        mode: 'marathon',
        elapsedMs: 10_000,
        placements: valid,
      },
      { sessionManager: manager, walletStore: wallet }
    );
    expect(hijackRes.ok).toBe(false);
    if (!hijackRes.ok) {
      expect(hijackRes.statusCode).toBe(403);
      expect(hijackRes.reason).toBe('SESSION_OWNER_MISMATCH');
    }
    expect(wallet.getWallet('attacker-uid').balance).toBe(0);
  });

  it('credits First Completed Game via genuine seeded replay and blocks forged instant Ultra 2M completions', () => {
    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const wallet = new MemoryCoinWalletStore();

    // Start an Ultra 2M session
    const session = manager.startSession('player-ultra', 'ultra');
    const placements = buildValidSeededPlacements(session.seed, 3);

    // Attempt to claim Ultra 2M completion only 2 seconds after session start (spoofed elapsedMs: 120_000)
    const fastClaim = verifyAndCreditMilestoneReward(
      {
        userId: 'player-ultra',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'ultra-fast-claim',
        mode: 'ultra',
        elapsedMs: 120_000,
        placements,
        nowMs: session.startedAtMs + 2_000, // Only 2s wall-clock elapsed!
      },
      { sessionManager: manager, walletStore: wallet }
    );

    expect(fastClaim.ok).toBe(true);
    if (!fastClaim.ok) return;
    // Only First Completed Game (20 coins) is credited; Ultra 2M milestone MUST NOT be credited!
    expect(fastClaim.awardedMilestones.map((m) => m.milestoneId)).toEqual(['ms_first_completed_game']);
    expect(fastClaim.creditedCoins).toBe(20);

    // Now start a second Ultra session and claim after genuine >= 2 minutes wall-clock time
    const session2 = manager.startSession('player-ultra', 'ultra');
    const placements2 = buildValidSeededPlacements(session2.seed, 3);
    const genuineUltra = verifyAndCreditMilestoneReward(
      {
        userId: 'player-ultra',
        sessionId: session2.sessionId,
        nonce: session2.nonce,
        idempotencyKey: 'ultra-genuine-claim',
        mode: 'ultra',
        elapsedMs: 120_000,
        placements: placements2,
        nowMs: session2.startedAtMs + 121_000,
      },
      { sessionManager: manager, walletStore: wallet }
    );

    expect(genuineUltra.ok).toBe(true);
    if (!genuineUltra.ok) return;
    // First Completed Game is NOT re-awarded (one-time account); Complete Ultra 2M IS awarded (+20)
    expect(genuineUltra.awardedMilestones.map((m) => m.milestoneId)).toEqual(['ms_complete_ultra_2m']);
    expect(genuineUltra.creditedCoins).toBe(20);
    expect(genuineUltra.balance).toBe(40);
  });

  it('awards 0 coins for Zen mode when zenCoinEligible is false', () => {
    const manager = new CompetitiveSessionManager(new MemorySessionStore());
    const wallet = new MemoryCoinWalletStore();
    const session = manager.startSession('player-zen', 'zen');

    const res = verifyAndCreditMilestoneReward(
      {
        userId: 'player-zen',
        sessionId: session.sessionId,
        nonce: session.nonce,
        idempotencyKey: 'zen-claim-1',
        mode: 'zen',
        elapsedMs: 60_000,
        placements: buildValidSeededPlacements(session.seed, 2),
      },
      { sessionManager: manager, walletStore: wallet }
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.creditedCoins).toBe(0);
      expect(res.awardedMilestones).toHaveLength(0);
      expect(res.reason).toBe('ZEN_NOT_COIN_ELIGIBLE');
    }
  });
});

describe('FE-017 & FE-018: One-Time Account, Per-Session & Daily IST Reset Caps with Durable Persistence', () => {
  it('enforces one-time account uniqueness, per-session uniqueness, and Asia/Kolkata daily reset across restarts', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blocato-v16-caps-'));
    const storePath = path.join(dir, 'wallet.json');
    const store1 = new FileBackedCoinWalletStore({ filePath: storePath });

    const day1Utc = Date.UTC(2026, 10, 20, 8, 0, 0); // 2026-11-20 13:30 IST
    const day1LaterUtc = Date.UTC(2026, 10, 20, 18, 0, 0); // 2026-11-20 23:30 IST (still same IST day)
    const day2Utc = Date.UTC(2026, 10, 20, 18, 35, 0); // 2026-11-21 00:05 IST (next IST day)

    // Run 1 on Day 1: Marathon with 22 verified lines
    // Eligible: ms_first_completed_game (20), ms_session_10_lines (10), ms_daily_20_line_mastery (25) = 55 coins
    const run1 = store1.creditVerifiedMilestonesAtomically({
      userId: 'player-caps',
      sessionId: 'sess-day1-a',
      idempotencyKey: 'idem-day1-a',
      mode: 'marathon',
      verifiedScore: 3000,
      verifiedLines: 22,
      completedGame: true,
      isSprint40Complete: false,
      isUltra2MComplete: false,
      nowMs: day1Utc,
    });
    expect(run1.creditedCoins).toBe(55);
    expect(run1.awardedMilestones.map((m) => m.milestoneId)).toEqual([
      'ms_first_completed_game',
      'ms_session_10_lines',
      'ms_daily_20_line_mastery',
    ]);

    // Simulate process restart with new FileBackedCoinWalletStore instance
    const store2 = new FileBackedCoinWalletStore({ filePath: storePath });

    // Run 2 later SAME UTC day: Marathon with 25 verified lines
    // One-time account (ms_first_completed_game) BLOCKED, Daily cap (ms_daily_20_line_mastery) BLOCKED!
    // Only repeatable per-session (ms_session_10_lines = 10) is awarded!
    const run2 = store2.creditVerifiedMilestonesAtomically({
      userId: 'player-caps',
      sessionId: 'sess-day1-b',
      idempotencyKey: 'idem-day1-b',
      mode: 'marathon',
      verifiedScore: 4200,
      verifiedLines: 25,
      completedGame: true,
      isSprint40Complete: false,
      isUltra2MComplete: false,
      nowMs: day1LaterUtc,
    });
    expect(run2.creditedCoins).toBe(10);
    expect(run2.awardedMilestones.map((m) => m.milestoneId)).toEqual(['ms_session_10_lines']);
    expect(run2.balance).toBe(65);

    // Verify status summary reflects claimed_once and period_cap_reached on Day 1
    const snapDay1 = store2.getWallet('player-caps', day1LaterUtc);
    expect(snapDay1.milestones.find((m) => m.id === 'ms_first_completed_game')?.status).toBe(
      'claimed_once'
    );
    expect(snapDay1.milestones.find((m) => m.id === 'ms_daily_20_line_mastery')?.status).toBe(
      'period_cap_reached'
    );

    // Run 3 after UTC midnight on Day 2: Marathon with 20 verified lines
    // Daily milestone resets at 00:00 UTC -> awards ms_session_10_lines (10) + ms_daily_20_line_mastery (25) = 35
    // One-time account milestone STILL blocked forever!
    const run3 = store2.creditVerifiedMilestonesAtomically({
      userId: 'player-caps',
      sessionId: 'sess-day2-a',
      idempotencyKey: 'idem-day2-a',
      mode: 'marathon',
      verifiedScore: 3100,
      verifiedLines: 20,
      completedGame: true,
      isSprint40Complete: false,
      isUltra2MComplete: false,
      nowMs: day2Utc,
    });
    expect(run3.creditedCoins).toBe(35);
    expect(run3.awardedMilestones.map((m) => m.milestoneId)).toEqual([
      'ms_session_10_lines',
      'ms_daily_20_line_mastery',
    ]);
    expect(run3.balance).toBe(100);

    // Ledger reconciliation: sum of every transaction === wallet balance
    const finalSnap = store2.getWallet('player-caps', day2Utc);
    const ledgerTotal = finalSnap.transactions.reduce((sum, tx) => sum + tx.amount, 0);
    expect(ledgerTotal).toBe(finalSnap.balance);

    fs.rmSync(dir, { recursive: true, force: true });
  });
});
