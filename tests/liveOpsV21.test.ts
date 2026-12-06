/**
 * Blocato® Arcade - v2.1 Daily Engagement & Live-Ops Acceptance Test Suite
 *
 * Covers Requirements v2.1 Sections 16–23:
 * - FE-020: Daily Lucky Draw Circle (IST boundary, CSPRNG distribution, idempotency, wallet ledger reconciliation, zero paid spins)
 * - FE-021: Six-Day Daily Sign-In & Play Streak (verified game required, single increment/day, missed day reset, grace disabled, Day 6 rollover, restart durability)
 * - FE-023: Treasure Trail / Linear Milestone Path (sequential non-skippable, cumulative verified activity, Step 5 cosmetic unlock + fallback, Step 8 badge)
 * - FE-024: Weekly Asynchronous Tournaments (mode boards, Zen excluded, best-score-per-account, deterministic tie-breaks, revived-run disclosure, finalization & idempotent payout)
 * - FE-026: Block Collection Album & Cosmetic Sets (non-competitive badges only, locked equip rejected, cross-reload persistence)
 * - FE-027: Weekend / Seasonal Events (server-scheduled IST window, eligible modes, idempotent claims)
 * - FE-028: Player Level & Profile Showcase (deterministic XP curve, server-authoritative XP, profile privacy persistence)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  COSMETIC_COLLECTION_SETS,
  DAILY_LUCKY_DRAW_CONFIG,
  LIVE_OPS_TIMEZONE,
  SIX_DAY_STREAK_CONFIG,
  TREASURE_TRAIL_CONFIG,
  WEEKLY_TOURNAMENT_CONFIG,
  computePlayerLevelFromXp,
  getIstDateKey,
  getIstWeeklyTournamentWindow,
} from '../src/config/liveOpsConfig';
import {
  FileBackedCoinWalletStore,
  MemoryCoinWalletStore,
} from '../src/server/coinWalletStore';
import {
  FileBackedProgressionStore,
  MemoryProgressionStore,
} from '../src/server/progressionStore';
import {
  FileBackedLiveOpsStore,
  MemoryLiveOpsStore,
  sortTournamentEntriesDeterministic,
} from '../src/server/liveOpsStore';

const tempDirs: string[] = [];

function createTempFile(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blocato-v21-'));
  tempDirs.push(dir);
  return path.join(dir, name);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Helper: UTC ms for a specific IST date & time (IST = UTC + 5h30m)
function istMs(year: number, month: number, day: number, hour = 12, minute = 0, second = 0): number {
  const utc = Date.UTC(year, month - 1, day, hour, minute, second);
  return utc - (5 * 60 + 30) * 60 * 1000;
}

describe('v2.1 Configuration & Free-to-Play Guardrails (Sections 16 & 22)', () => {
  it('uses Asia/Kolkata (IST) default timezone, sums Lucky Draw weights to 100%, and disables paid spins & grace day', () => {
    expect(LIVE_OPS_TIMEZONE).toBe('Asia/Kolkata');
    const totalPct = DAILY_LUCKY_DRAW_CONFIG.bands.reduce((acc, b) => acc + b.probabilityPct, 0);
    expect(totalPct).toBe(100);
    expect(DAILY_LUCKY_DRAW_CONFIG.paidSpinsAllowed).toBe(false);
    expect(DAILY_LUCKY_DRAW_CONFIG.coinPurchasedSpinsAllowed).toBe(false);
    expect(DAILY_LUCKY_DRAW_CONFIG.cashConversionAllowed).toBe(false);
    expect(DAILY_LUCKY_DRAW_CONFIG.guestEligible).toBe(false);
    expect(DAILY_LUCKY_DRAW_CONFIG.approvalStatus).toBe('illustrative_unapproved');
    expect(SIX_DAY_STREAK_CONFIG.allowGraceDay).toBe(false);
    expect(TREASURE_TRAIL_CONFIG.allowPaidSkip).toBe(false);
    expect(WEEKLY_TOURNAMENT_CONFIG.eligibleModes).toEqual(['marathon', 'sprint', 'ultra']);
    for (const set of COSMETIC_COLLECTION_SETS) {
      expect(set.rewardCoins).toBe(0);
      expect(set.gameplayAdvantage).toBe(false);
    }
  });

  it('computes IST midnight boundaries accurately around 23:59:59 IST vs 00:00:01 IST', () => {
    const beforeMidnight = istMs(2026, 12, 5, 23, 59, 59);
    const afterMidnight = istMs(2026, 12, 6, 0, 0, 1);
    expect(getIstDateKey(beforeMidnight)).toBe('2026-12-05');
    expect(getIstDateKey(afterMidnight)).toBe('2026-12-06');
  });
});

describe('FE-020 — Daily Lucky Draw Circle', () => {
  it('allows one spin per account per IST day, enforces idempotency vs duplicate block, and rolls over at midnight IST', () => {
    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore(wallet);
    const liveOps = new MemoryLiveOpsStore(wallet, progression);

    const day1Late = istMs(2026, 12, 5, 23, 59, 30);
    const first = liveOps.spinDailyLuckyDraw({
      userId: 'u_draw_1',
      idempotencyKey: 'ld_key_1',
      nowMs: day1Late,
    });
    expect(first.ok).toBe(true);
    expect(first.draw?.istDateKey).toBe('2026-12-05');
    expect(first.draw?.coins).toBeGreaterThan(0);

    const balanceAfterFirst = wallet.getWallet('u_draw_1').balance;
    expect(balanceAfterFirst).toBe(first.draw?.coins);

    // Retry with SAME idempotency key returns original draw without second credit
    const retry = liveOps.spinDailyLuckyDraw({
      userId: 'u_draw_1',
      idempotencyKey: 'ld_key_1',
      nowMs: day1Late + 5000,
    });
    expect(retry.ok).toBe(true);
    expect(retry.duplicate).toBe(true);
    expect(retry.draw?.drawId).toBe(first.draw?.drawId);
    expect(wallet.getWallet('u_draw_1').balance).toBe(balanceAfterFirst);

    // Second spin attempt same IST day with DIFFERENT idempotency key is rejected
    const secondSameDay = liveOps.spinDailyLuckyDraw({
      userId: 'u_draw_1',
      idempotencyKey: 'ld_key_2',
      nowMs: day1Late + 10000,
    });
    expect(secondSameDay.ok).toBe(false);
    expect(wallet.getWallet('u_draw_1').balance).toBe(balanceAfterFirst);

    // Midnight IST passes -> Day 2 spin succeeds and reconciles ledger
    const day2Early = istMs(2026, 12, 6, 0, 0, 15);
    const day2Spin = liveOps.spinDailyLuckyDraw({
      userId: 'u_draw_1',
      idempotencyKey: 'ld_key_3',
      nowMs: day2Early,
    });
    expect(day2Spin.ok).toBe(true);
    expect(day2Spin.draw?.istDateKey).toBe('2026-12-06');

    const finalWallet = wallet.getWallet('u_draw_1');
    const ledgerSum = finalWallet.transactions.reduce((acc, tx) => acc + tx.amount, 0);
    expect(finalWallet.balance).toBe(ledgerSum);
    expect(finalWallet.balance).toBe((first.draw?.coins ?? 0) + (day2Spin.draw?.coins ?? 0));
  });

  it('matches published probability weights across 1,000 server-side CSPRNG draws', () => {
    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore(wallet);
    const liveOps = new MemoryLiveOpsStore(wallet, progression);

    const counts: Record<string, number> = {};
    const sampleSize = 1000;
    const baseMs = istMs(2026, 12, 5, 10, 0, 0);

    for (let i = 0; i < sampleSize; i++) {
      const res = liveOps.spinDailyLuckyDraw({
        userId: `u_sample_${i}`,
        idempotencyKey: `ld_s_${i}`,
        nowMs: baseMs,
      });
      expect(res.ok).toBe(true);
      const bandId = res.draw!.bandId;
      counts[bandId] = (counts[bandId] || 0) + 1;
    }

    // Check every band appears within generous statistical tolerance (±7% absolute around published weight)
    for (const band of DAILY_LUCKY_DRAW_CONFIG.bands) {
      const observedPct = ((counts[band.id] || 0) / sampleSize) * 100;
      expect(Math.abs(observedPct - band.probabilityPct)).toBeLessThan(7);
    }
  });
});

describe('FE-021 — Six-Day Daily Sign-In & Play Streak', () => {
  it('does NOT qualify from login alone, counts 1 day per IST date regardless of multiple games, resets on missed day, and rolls over atomically on Day 6', () => {
    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore(wallet);
    const liveOps = new MemoryLiveOpsStore(wallet, progression);

    const day1 = istMs(2026, 12, 1, 14, 0, 0);

    // Login alone without qualifying game -> Day 1 claim must fail
    const snapBeforePlay = liveOps.getSnapshot('u_streak_1', day1);
    expect(snapBeforePlay.streak.currentStreakDay).toBe(0);
    expect(snapBeforePlay.streak.qualifiedToday).toBe(false);
    const failClaim = liveOps.claimStreakDay({
      userId: 'u_streak_1',
      day: 1,
      idempotencyKey: 'stk_fail_1',
      nowMs: day1,
    });
    expect(failClaim.ok).toBe(false);

    // Zen run does NOT qualify
    liveOps.recordQualifyingVerifiedRun({
      userId: 'u_streak_1',
      sessionId: 'sess_zen_1',
      mode: 'zen',
      verifiedScore: 5000,
      verifiedLines: 20,
      elapsedMs: 60000,
      isSprint40Complete: false,
      revived: false,
      nowMs: day1,
    });
    expect(liveOps.getSnapshot('u_streak_1', day1).streak.currentStreakDay).toBe(0);

    // Two valid ranked Marathon games on Day 1 -> streak increments to 1 ONLY once
    liveOps.recordQualifyingVerifiedRun({
      userId: 'u_streak_1',
      sessionId: 'sess_d1_a',
      mode: 'marathon',
      verifiedScore: 1500,
      verifiedLines: 10,
      elapsedMs: 45000,
      isSprint40Complete: false,
      revived: false,
      nowMs: day1,
    });
    liveOps.recordQualifyingVerifiedRun({
      userId: 'u_streak_1',
      sessionId: 'sess_d1_b',
      mode: 'marathon',
      verifiedScore: 3000,
      verifiedLines: 18,
      elapsedMs: 65000,
      isSprint40Complete: false,
      revived: false,
      nowMs: day1 + 600_000,
    });
    const afterDay1 = liveOps.getSnapshot('u_streak_1', day1 + 700_000);
    expect(afterDay1.streak.currentStreakDay).toBe(1);
    expect(afterDay1.streak.qualifiedToday).toBe(true);

    // Claim Day 1 idempotently
    const claim1 = liveOps.claimStreakDay({
      userId: 'u_streak_1',
      day: 1,
      idempotencyKey: 'stk_d1',
      nowMs: day1 + 800_000,
    });
    expect(claim1.ok).toBe(true);
    const balAfter1 = wallet.getWallet('u_streak_1').balance;
    const claim1Retry = liveOps.claimStreakDay({
      userId: 'u_streak_1',
      day: 1,
      idempotencyKey: 'stk_d1',
      nowMs: day1 + 900_000,
    });
    expect(claim1Retry.ok).toBe(true);
    expect(claim1Retry.duplicate).toBe(true);
    expect(wallet.getWallet('u_streak_1').balance).toBe(balAfter1);

    // Skip Day 2 -> On Day 3 before playing, effective streak displays 0 (missed-day reset; grace day disabled)
    const day3 = istMs(2026, 12, 3, 14, 0, 0);
    const beforeDay3Play = liveOps.getSnapshot('u_streak_1', day3);
    expect(beforeDay3Play.streak.currentStreakDay).toBe(0);
    liveOps.recordQualifyingVerifiedRun({
      userId: 'u_streak_1',
      sessionId: 'sess_d3_reset',
      mode: 'marathon',
      verifiedScore: 1200,
      verifiedLines: 8,
      elapsedMs: 35000,
      isSprint40Complete: false,
      revived: false,
      nowMs: day3,
    });
    expect(liveOps.getSnapshot('u_streak_1', day3).streak.currentStreakDay).toBe(1);

    // Complete 6 consecutive qualifying IST days (Dec 3..Dec 8) and claim Day 6
    for (let offset = 1; offset <= 5; offset++) {
      const ts = istMs(2026, 12, 3 + offset, 15, 0, 0);
      liveOps.recordQualifyingVerifiedRun({
        userId: 'u_streak_1',
        sessionId: `sess_consec_${offset}`,
        mode: 'marathon',
        verifiedScore: 2000,
        verifiedLines: 12,
        elapsedMs: 40000,
        isSprint40Complete: false,
        revived: false,
        nowMs: ts,
      });
    }
    const day6Ts = istMs(2026, 12, 8, 16, 0, 0);
    expect(liveOps.getSnapshot('u_streak_1', day6Ts).streak.currentStreakDay).toBe(6);

    const claimDay6 = liveOps.claimStreakDay({
      userId: 'u_streak_1',
      day: 6,
      idempotencyKey: 'stk_d6_c1',
      nowMs: day6Ts,
    });
    expect(claimDay6.ok).toBe(true);
    expect(claimDay6.cycleRolledOver).toBe(true);
    expect(claimDay6.creditedCoins).toBe(SIX_DAY_STREAK_CONFIG.days[5].coins);
    // Cycle rolled over atomically to Cycle 2
    expect(claimDay6.snapshot.streak.cycleNumber).toBe(2);
    expect(claimDay6.snapshot.streak.currentStreakDay).toBe(0);
  });

  it('persists Lucky Draw, Streak, and Privacy state durably across FileBacked store restarts', () => {
    const walletPath = createTempFile('wallet.json');
    const progPath = createTempFile('prog.json');
    const liveOpsPath = createTempFile('liveops.json');

    const now = istMs(2026, 12, 5, 11, 0, 0);
    const wallet1 = new FileBackedCoinWalletStore({ filePath: walletPath });
    const prog1 = new FileBackedProgressionStore(progPath, wallet1);
    const live1 = new FileBackedLiveOpsStore(liveOpsPath, wallet1, prog1);

    const spinRes = live1.spinDailyLuckyDraw({
      userId: 'u_persist',
      idempotencyKey: 'ld_persist_1',
      nowMs: now,
    });
    expect(spinRes.ok).toBe(true);

    live1.recordQualifyingVerifiedRun({
      userId: 'u_persist',
      sessionId: 'sess_p1',
      mode: 'marathon',
      verifiedScore: 4500,
      verifiedLines: 25,
      elapsedMs: 90000,
      isSprint40Complete: false,
      revived: false,
      nowMs: now,
    });
    live1.updateProfilePrivacy({
      userId: 'u_persist',
      privacy: { showVerifiedStatsPublic: false, showCollectionPublic: true },
      nowMs: now,
    });

    // Simulate backend process restart by constructing brand new FileBacked instances
    const wallet2 = new FileBackedCoinWalletStore({ filePath: walletPath });
    const prog2 = new FileBackedProgressionStore(progPath, wallet2);
    const live2 = new FileBackedLiveOpsStore(liveOpsPath, wallet2, prog2);

    const restored = live2.getSnapshot('u_persist', now + 5000);
    expect(restored.luckyDraw.canSpinToday).toBe(false);
    expect(restored.luckyDraw.todayDraw?.drawId).toBe(spinRes.draw?.drawId);
    expect(restored.streak.currentStreakDay).toBe(1);
    expect(restored.profilePrivacy.showVerifiedStatsPublic).toBe(false);
    expect(restored.profilePrivacy.showCollectionPublic).toBe(true);
    expect(wallet2.getWallet('u_persist').balance).toBe(spinRes.draw?.coins);
  });
});

describe('FE-023 — Treasure Trail Linear Milestone Path', () => {
  it('enforces sequential non-skippable claiming, unlocks Step 5 cosmetic into progression inventory, and awards Step 8 badge', () => {
    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore(wallet);
    const liveOps = new MemoryLiveOpsStore(wallet, progression);

    const t0 = istMs(2026, 12, 5, 10, 0, 0);

    // Record enough verified runs to meet all 8 trail thresholds (5+ games, 250+ lines, 15,000+ best score, 3+ achievements)
    for (let i = 0; i < 14; i++) {
      const mode = i === 0 ? 'sprint' : i === 1 ? 'ultra' : 'marathon';
      const verifiedLines = mode === 'sprint' ? 40 : 25;
      const verifiedScore = i === 2 ? 18000 : 4000;
      progression.recordVerifiedRun({
        userId: 'u_trail',
        sessionId: `tr_sess_${i}`,
        mode,
        verifiedScore,
        verifiedLines,
        elapsedMs: 60000,
        quads: 2,
        tSpins: 1,
        maxCombo: 3,
        revived: false,
        isSprint40Complete: mode === 'sprint',
        isUltra2MComplete: mode === 'ultra',
        nowMs: t0 + i * 60000,
      });
      liveOps.recordQualifyingVerifiedRun({
        userId: 'u_trail',
        sessionId: `tr_sess_${i}`,
        mode,
        verifiedScore,
        verifiedLines,
        elapsedMs: 60000,
        isSprint40Complete: mode === 'sprint',
        revived: false,
        nowMs: t0 + i * 60000,
      });
    }

    // Attempting to skip Step 1 and claim Step 2 must fail
    const skipAttempt = liveOps.claimTreasureTrailStep({
      userId: 'u_trail',
      stepId: TREASURE_TRAIL_CONFIG.nodes[1].id,
      idempotencyKey: 'tr_skip_2',
      nowMs: t0 + 2_000_000,
    });
    expect(skipAttempt.ok).toBe(false);
    expect(skipAttempt.reason).toBe('PREVIOUS_TRAIL_STEP_REQUIRED');

    // Claim Steps 1 through 8 sequentially
    let step5Cosmetic: string | undefined;
    let step8Badge: string | undefined;
    for (const node of TREASURE_TRAIL_CONFIG.nodes) {
      const res = liveOps.claimTreasureTrailStep({
        userId: 'u_trail',
        stepId: node.id,
        idempotencyKey: `tr_claim_${node.id}`,
        nowMs: t0 + 2_000_000 + node.step * 1000,
      });
      expect(res.ok).toBe(true);
      if (node.step === 5) step5Cosmetic = res.grantedCosmeticId;
      if (node.step === 8) step8Badge = res.grantedBadgeId;
    }

    expect(step5Cosmetic).toBe('cos_fx_scanlines');
    expect(step8Badge).toBe('trail_master_v21');

    // Step 5 cosmetic must now be owned in server-authoritative progression store and equippable
    const progSnap = progression.getProgression('u_trail', t0 + 3_000_000);
    expect(progSnap.ownedCosmetics).toContain('cos_fx_scanlines');
    const equipRes = progression.equipCosmetic({
      userId: 'u_trail',
      category: 'board_effect',
      applyKey: 'scanlines',
    });
    expect(equipRes.ok).toBe(true);
  });
});

describe('FE-024 — Weekly Asynchronous Tournaments', () => {
  it('excludes Zen, retains best valid result per account, applies deterministic tie-breaks, discloses revived runs, and pays out idempotently after finalization', () => {
    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore(wallet);
    const liveOps = new MemoryLiveOpsStore(wallet, progression);

    const midWeek = istMs(2026, 12, 3, 18, 0, 0); // Thursday IST
    const window = getIstWeeklyTournamentWindow(midWeek);
    const marathonTournamentId = `tourn_${window.weekId}_marathon`;

    // Player A submits 5,000 then a worse 3,000 -> 5,000 retained
    liveOps.recordQualifyingVerifiedRun({
      userId: 'u_a',
      playerName: 'Alpha',
      sessionId: 't_a1',
      mode: 'marathon',
      verifiedScore: 5000,
      verifiedLines: 30,
      elapsedMs: 120000,
      isSprint40Complete: false,
      revived: false,
      nowMs: midWeek,
    });
    liveOps.recordQualifyingVerifiedRun({
      userId: 'u_a',
      playerName: 'Alpha',
      sessionId: 't_a2',
      mode: 'marathon',
      verifiedScore: 3000,
      verifiedLines: 20,
      elapsedMs: 80000,
      isSprint40Complete: false,
      revived: false,
      nowMs: midWeek + 60000,
    });

    // Player B ties score 5,000 with MORE lines (35) and revived: true -> ranks #1 via deterministic tie-break & visibly marked revived
    liveOps.recordQualifyingVerifiedRun({
      userId: 'u_b',
      playerName: 'Bravo',
      sessionId: 't_b1',
      mode: 'marathon',
      verifiedScore: 5000,
      verifiedLines: 35,
      elapsedMs: 140000,
      isSprint40Complete: false,
      revived: true,
      nowMs: midWeek + 120000,
    });

    // Zen run must NEVER enter any tournament
    liveOps.recordQualifyingVerifiedRun({
      userId: 'u_z',
      playerName: 'ZenOnly',
      sessionId: 't_z1',
      mode: 'zen',
      verifiedScore: 99999,
      verifiedLines: 200,
      elapsedMs: 300000,
      isSprint40Complete: false,
      revived: false,
      nowMs: midWeek + 180000,
    });

    const snapDuring = liveOps.getSnapshot('u_b', midWeek + 200000);
    const boardDuring = snapDuring.tournaments.find((t) => t.tournamentId === marathonTournamentId)!;
    expect(boardDuring).toBeDefined();
    expect(boardDuring.topEntries).toHaveLength(2);
    expect(boardDuring.topEntries[0].userId).toBe('u_b');
    expect(boardDuring.topEntries[0].revived).toBe(true);
    expect(boardDuring.topEntries[1].userId).toBe('u_a');
    expect(boardDuring.topEntries[1].score).toBe(5000);

    // Finalize after tournament window closes
    const afterClose = window.endAtMs + 60_000;
    const fin = liveOps.finalizeWeeklyTournament({
      tournamentId: marathonTournamentId,
      nowMs: afterClose,
    });
    expect(fin.ok).toBe(true);
    expect(fin.participantCount).toBe(2);

    // Claim payout for Rank #1 (u_b) and verify idempotent retry
    const claim1 = liveOps.claimTournamentReward({
      userId: 'u_b',
      tournamentId: marathonTournamentId,
      idempotencyKey: 'trn_pay_b1',
      nowMs: afterClose + 1000,
    });
    expect(claim1.ok).toBe(true);
    expect(claim1.rank).toBe(1);
    expect(claim1.creditedCoins).toBe(WEEKLY_TOURNAMENT_CONFIG.rewardTiers[0].coins);
    const balB = wallet.getWallet('u_b').balance;

    const claim1Retry = liveOps.claimTournamentReward({
      userId: 'u_b',
      tournamentId: marathonTournamentId,
      idempotencyKey: 'trn_pay_b1',
      nowMs: afterClose + 2000,
    });
    expect(claim1Retry.ok).toBe(true);
    expect(claim1Retry.duplicate).toBe(true);
    expect(wallet.getWallet('u_b').balance).toBe(balB);
  });

  it('sorts Sprint 40L entries deterministically by fastest completion time then higher score then earlier timestamp', () => {
    const sorted = sortTournamentEntriesDeterministic('sprint', [
      {
        userId: 'u2',
        playerName: 'Slow',
        mode: 'sprint',
        sessionId: 's2',
        score: 8000,
        lines: 40,
        elapsedMs: 72000,
        completed40L: true,
        revived: false,
        recordedAtMs: 2000,
      },
      {
        userId: 'u3',
        playerName: 'FastTieLowScore',
        mode: 'sprint',
        sessionId: 's3',
        score: 6000,
        lines: 40,
        elapsedMs: 55000,
        completed40L: true,
        revived: false,
        recordedAtMs: 1000,
      },
      {
        userId: 'u1',
        playerName: 'FastTieHighScore',
        mode: 'sprint',
        sessionId: 's1',
        score: 7500,
        lines: 40,
        elapsedMs: 55000,
        completed40L: true,
        revived: false,
        recordedAtMs: 3000,
      },
    ]);
    expect(sorted.map((e) => e.userId)).toEqual(['u1', 'u3', 'u2']);
  });
});

describe('FE-026, FE-027, FE-028 — Collection Album, Seasonal Events & Player Level Curve', () => {
  it('computes player level deterministically from server-authoritative XP (FE-028)', () => {
    const lv1 = computePlayerLevelFromXp(0);
    expect(lv1.level).toBe(1);
    expect(lv1.xpForNextLevel).toBe(150);

    const lv1Edge = computePlayerLevelFromXp(149);
    expect(lv1Edge.level).toBe(1);

    const lv2 = computePlayerLevelFromXp(150);
    expect(lv2.level).toBe(2);
    expect(lv2.xpIntoLevel).toBe(0);
    expect(lv2.xpForNextLevel).toBe(250);

    const lv3 = computePlayerLevelFromXp(400);
    expect(lv3.level).toBe(3);
  });

  it('tracks active IST seasonal event progress on eligible modes only and pays out idempotently (FE-027)', () => {
    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore(wallet);
    const liveOps = new MemoryLiveOpsStore(wallet, progression);

    // Saturday IST (Dec 5, 2026) -> Weekend Marathon Endurance & Weekly Precision Blitz active
    const satIst = istMs(2026, 12, 5, 16, 0, 0);
    const snap0 = liveOps.getSnapshot('u_evt', satIst);
    const marathonEvt = snap0.seasonalEvents.find((e) => e.id.includes('weekend_marathon'));
    expect(marathonEvt).toBeDefined();
    expect(marathonEvt?.status).toBe('active');

    // Submit Marathon run scoring >= 3,000 points
    liveOps.recordQualifyingVerifiedRun({
      userId: 'u_evt',
      sessionId: 'evt_m_1',
      mode: 'marathon',
      verifiedScore: 6000,
      verifiedLines: 25,
      elapsedMs: 90000,
      isSprint40Complete: false,
      revived: false,
      nowMs: satIst + 10000,
    });

    const claim = liveOps.claimSeasonalEventReward({
      userId: 'u_evt',
      eventId: marathonEvt!.id,
      idempotencyKey: 'evt_claim_1',
      nowMs: satIst + 50000,
    });
    expect(claim.ok).toBe(true);
    expect(claim.creditedCoins).toBe(marathonEvt!.rewardCoins);
    const bal = wallet.getWallet('u_evt').balance;

    // Duplicate claim does not double-credit
    const dup = liveOps.claimSeasonalEventReward({
      userId: 'u_evt',
      eventId: marathonEvt!.id,
      idempotencyKey: 'evt_claim_2',
      nowMs: satIst + 60000,
    });
    expect(dup.ok).toBe(false);
    expect(wallet.getWallet('u_evt').balance).toBe(bal);
  });

  it('rejects equipping locked cosmetics and awards non-competitive collection set badge when all items in set are owned (FE-026)', () => {
    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore(wallet);
    const liveOps = new MemoryLiveOpsStore(wallet, progression);

    // Locked item cannot be equipped
    const denied = progression.equipCosmetic({
      userId: 'u_col',
      category: 'block_skin',
      applyKey: 'holo',
    });
    expect(denied.ok).toBe(false);

    // Grant all items in the first collection set server-side
    const firstSet = COSMETIC_COLLECTION_SETS[0];
    for (const itemId of firstSet.itemIds) {
      progression.grantCosmeticReward({
        userId: 'u_col',
        itemId,
        sourceKey: `test_grant_${itemId}`,
      });
    }

    const snap = liveOps.getSnapshot('u_col');
    const setView = snap.collectionAlbum.sets.find((s) => s.id === firstSet.id)!;
    expect(setView.completed).toBe(true);
    expect(snap.collectionAlbum.earnedSetBadges.map((b) => b.name)).toContain(
      firstSet.completionBadgeName
    );
  });
});
