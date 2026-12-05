/**
 * Blocato® Arcade - v2.0 Engagement, Retention, Cosmetic Shop, Personal-Best Ghost,
 * Competitive Leaderboard Cycles & Observability Automated Test Suite
 *
 * Covers:
 * - FE-009: Server-validated Achievements (mode, lines, score, skill), idempotent claims, restart durability
 * - FE-010: Rotating UTC Daily Missions, server-validated progress, UTC midnight rollover, anti-duplicate claim
 * - FE-012: Per-mode Verified Account Statistics (avg/median/best Sprint/revives) vs Local Guest Statistics
 * - FE-013: Cosmetic-only Shop (earned Gold Coins only, atomic spend, ownership enforcement, zero pay-to-win)
 * - FE-014: Deterministic Personal-Best Ghost checkpoints, PB comparison & live pace delta
 * - Phase 5: All-Time, Weekly (ISO Monday 00:00 UTC), and Monthly (1st 00:00 UTC) leaderboard cycle windows
 * - TR-013: Privacy-safe structured observability health & allowlisted telemetry counters
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ACHIEVEMENT_CATALOGUE,
  COSMETIC_SHOP_CATALOGUE,
  DAILY_MISSIONS_TIMEZONE,
  getRotatingDailyMissions,
} from '../src/config/engagementConfig';
import {
  FileBackedCoinWalletStore,
  MemoryCoinWalletStore,
} from '../src/server/coinWalletStore';
import {
  FileBackedProgressionStore,
  MemoryProgressionStore,
} from '../src/server/progressionStore';
import {
  buildGhostCheckpointsFromRun,
  evaluateGhostPaceDelta,
  getLeaderboardCycleWindow,
  isBetterGhostRun,
  isTimestampInCycle,
} from '../src/utils/leaderboardCycles';
import { computeLocalModeStats } from '../src/utils/localProgression';
import { ALLOWED_TELEMETRY_EVENTS, observability } from '../src/server/observability';
import type { ScoreEntry } from '../src/types/tetris';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('v2.0 FE-009 — Server-Validated Achievements & Durability', () => {
  it('auto-unlocks qualifying achievements on verified runs, rejects locked claims, and enforces idempotent coin/XP payouts', () => {
    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore(wallet);
    const fixedNow = Date.UTC(2026, 11, 5, 12, 0, 0);

    // Locked achievement cannot be claimed before verified run
    const lockedClaim = progression.claimAchievementReward({
      userId: 'uid_ach_1',
      achievementId: 'ach_first_verified_run',
      idempotencyKey: 'claim_locked_1',
      nowMs: fixedNow,
    });
    expect(lockedClaim.ok).toBe(false);
    expect(lockedClaim.reason).toBe('ACHIEVEMENT_NOT_UNLOCKED');

    // Record a verified ranked run that qualifies for Debut, 50 Lines, 5K Score, Quad, T-Spin, and Combo x4
    const outcome = progression.recordVerifiedRun({
      userId: 'uid_ach_1',
      sessionId: 'sess_v2_001',
      mode: 'marathon',
      verifiedScore: 6400,
      verifiedLines: 52,
      elapsedMs: 140_000,
      quads: 2,
      tSpins: 1,
      maxCombo: 4,
      revived: false,
      isSprint40Complete: false,
      isUltra2MComplete: false,
      nowMs: fixedNow,
    });

    expect(outcome.recorded).toBe(true);
    expect(outcome.duplicate).toBe(false);
    const unlockedIds = outcome.newlyUnlockedAchievements.map((a) => a.id);
    expect(unlockedIds).toContain('ach_first_verified_run');
    expect(unlockedIds).toContain('ach_line_sweeper_50');
    expect(unlockedIds).toContain('ach_high_scorer_5k');
    expect(unlockedIds).toContain('ach_first_quad');
    expect(unlockedIds).toContain('ach_tspin_specialist');
    expect(unlockedIds).toContain('ach_combo_streak_4');

    // Duplicate sessionId recording is ignored (idempotent)
    const dupRun = progression.recordVerifiedRun({
      userId: 'uid_ach_1',
      sessionId: 'sess_v2_001',
      mode: 'marathon',
      verifiedScore: 6400,
      verifiedLines: 52,
      elapsedMs: 140_000,
      quads: 2,
      tSpins: 1,
      maxCombo: 4,
      revived: false,
      isSprint40Complete: false,
      isUltra2MComplete: false,
      nowMs: fixedNow + 1000,
    });
    expect(dupRun.duplicate).toBe(true);
    expect(dupRun.snapshot.totalVerifiedGames).toBe(1);

    // Claim ach_first_verified_run (+15 Coins, +50 XP)
    const claim1 = progression.claimAchievementReward({
      userId: 'uid_ach_1',
      achievementId: 'ach_first_verified_run',
      idempotencyKey: 'idem_ach_debut',
      nowMs: fixedNow + 2000,
    });
    expect(claim1.ok).toBe(true);
    expect(claim1.creditedCoins).toBe(15);
    expect(claim1.creditedXp).toBe(50);
    expect(wallet.getWallet('uid_ach_1').balance).toBe(15);

    // Retry with same idempotencyKey returns duplicate=true with zero extra coins
    const claimRetry = progression.claimAchievementReward({
      userId: 'uid_ach_1',
      achievementId: 'ach_first_verified_run',
      idempotencyKey: 'idem_ach_debut',
      nowMs: fixedNow + 3000,
    });
    expect(claimRetry.ok).toBe(true);
    expect(claimRetry.duplicate).toBe(true);
    expect(wallet.getWallet('uid_ach_1').balance).toBe(15);

    // Second claim with a different idempotencyKey is rejected (already claimed)
    const claimSecond = progression.claimAchievementReward({
      userId: 'uid_ach_1',
      achievementId: 'ach_first_verified_run',
      idempotencyKey: 'idem_ach_debut_other',
      nowMs: fixedNow + 4000,
    });
    expect(claimSecond.ok).toBe(false);
    expect(claimSecond.reason).toBe('ACHIEVEMENT_ALREADY_CLAIMED');
    const achWallet = wallet.getWallet('uid_ach_1');
    expect(achWallet.balance).toBe(15);
    expect(achWallet.transactions.reduce((sum, tx) => sum + tx.amount, 0)).toBe(achWallet.balance);
  });

  it('persists progression, claimed achievements, and stats across file-backed restarts', () => {
    const dir = makeTempDir('blocato-prog-restart-');
    const walletPath = path.join(dir, 'wallet.json');
    const progPath = path.join(dir, 'progression.json');

    const walletA = new FileBackedCoinWalletStore({ filePath: walletPath });
    const progA = new FileBackedProgressionStore(progPath, walletA);

    progA.recordVerifiedRun({
      userId: 'uid_durable',
      sessionId: 'sess_durable_1',
      mode: 'sprint',
      verifiedScore: 3200,
      verifiedLines: 40,
      elapsedMs: 112_400,
      quads: 1,
      tSpins: 0,
      maxCombo: 2,
      revived: false,
      isSprint40Complete: true,
      isUltra2MComplete: false,
    });

    const claim = progA.claimAchievementReward({
      userId: 'uid_durable',
      achievementId: 'ach_sprint_sub_3m',
      idempotencyKey: 'idem_sprint_sub3',
    });
    expect(claim.ok).toBe(true);
    expect(claim.creditedCoins).toBe(40);

    // Simulate backend process restart
    const walletB = new FileBackedCoinWalletStore({ filePath: walletPath });
    const progB = new FileBackedProgressionStore(progPath, walletB);
    const snap = progB.getProgression('uid_durable');
    expect(snap.totalVerifiedGames).toBe(1);
    expect(snap.statsByMode.sprint.bestSprintMs).toBe(112_400);
    expect(snap.achievements.find((a) => a.id === 'ach_sprint_sub_3m')?.claimed).toBe(true);
    expect(walletB.getWallet('uid_durable').balance).toBe(40);
  });
});

describe('v2.0 FE-010 — Rotating UTC Daily Missions & Timezone Safety', () => {
  it('deterministically rotates 3 daily missions per UTC day and prevents cross-day / duplicate claims', () => {
    expect(DAILY_MISSIONS_TIMEZONE).toBe('UTC');
    const day1Ms = Date.UTC(2026, 11, 5, 10, 0, 0);
    const day2Ms = Date.UTC(2026, 11, 6, 0, 1, 0);

    const day1Missions = getRotatingDailyMissions('2026-12-05');
    const day1Again = getRotatingDailyMissions('2026-12-05');
    expect(day1Missions.length).toBe(3);
    expect(day1Missions.map((m) => m.id)).toEqual(day1Again.map((m) => m.id));

    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore(wallet);

    // Record verified runs on Day 1 that complete ALL possible daily metrics
    progression.recordVerifiedRun({
      userId: 'uid_dm',
      sessionId: 'sess_dm_1',
      mode: 'sprint',
      verifiedScore: 3000,
      verifiedLines: 40,
      elapsedMs: 120_000,
      quads: 2,
      tSpins: 0,
      maxCombo: 2,
      revived: false,
      isSprint40Complete: true,
      isUltra2MComplete: false,
      nowMs: day1Ms,
    });
    progression.recordVerifiedRun({
      userId: 'uid_dm',
      sessionId: 'sess_dm_2',
      mode: 'ultra',
      verifiedScore: 2200,
      verifiedLines: 22,
      elapsedMs: 120_000,
      quads: 1,
      tSpins: 0,
      maxCombo: 2,
      revived: false,
      isSprint40Complete: false,
      isUltra2MComplete: true,
      nowMs: day1Ms + 120_000,
    });

    const snapDay1 = progression.getProgression('uid_dm', day1Ms + 150_000);
    expect(snapDay1.utcDateKey).toBe('2026-12-05');
    const firstActive = snapDay1.dailyMissions[0];
    expect(firstActive.completed).toBe(true);

    // Claim once on Day 1
    const claim = progression.claimDailyMissionReward({
      userId: 'uid_dm',
      missionId: firstActive.id,
      idempotencyKey: 'dm_claim_1',
      nowMs: day1Ms + 160_000,
    });
    expect(claim.ok).toBe(true);
    expect(claim.creditedCoins).toBe(firstActive.rewardCoins);

    // Duplicate claim with different key on same day rejected
    const dupClaim = progression.claimDailyMissionReward({
      userId: 'uid_dm',
      missionId: firstActive.id,
      idempotencyKey: 'dm_claim_2',
      nowMs: day1Ms + 170_000,
    });
    expect(dupClaim.ok).toBe(false);
    expect(dupClaim.reason).toBe('MISSION_ALREADY_CLAIMED');

    // After 00:00 UTC rollover to Day 2, daily counters reset cleanly to 0
    const snapDay2 = progression.getProgression('uid_dm', day2Ms);
    expect(snapDay2.utcDateKey).toBe('2026-12-06');
    expect(snapDay2.dailyMissions.every((m) => m.currentValue === 0 && !m.completed)).toBe(true);
  });
});

describe('v2.0 FE-012 — Verified Account Stats vs Local/Guest Stats Separation', () => {
  it('computes accurate average, median, Sprint best, and revived counts while distinguishing verified vs local stats', () => {
    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore(wallet);

    // 3 verified Marathon runs: scores 1000, 4000, 10000 -> avg 5000, median 4000
    [
      { id: 'm1', score: 1000, lines: 10, revived: false },
      { id: 'm2', score: 4000, lines: 20, revived: true },
      { id: 'm3', score: 10000, lines: 35, revived: false },
    ].forEach((r) => {
      progression.recordVerifiedRun({
        userId: 'uid_stats',
        sessionId: r.id,
        mode: 'marathon',
        verifiedScore: r.score,
        verifiedLines: r.lines,
        elapsedMs: 60_000,
        quads: 1,
        tSpins: 0,
        maxCombo: 2,
        revived: r.revived,
        isSprint40Complete: false,
        isUltra2MComplete: false,
      });
    });

    const verified = progression.getProgression('uid_stats');
    expect(verified.authoritative).toBe(true);
    expect(verified.statsByMode.marathon.gamesPlayed).toBe(3);
    expect(verified.statsByMode.marathon.bestScore).toBe(10000);
    expect(verified.statsByMode.marathon.averageScore).toBe(5000);
    expect(verified.statsByMode.marathon.medianScore).toBe(4000);
    expect(verified.statsByMode.marathon.revivedRuns).toBe(1);

    // Local/Guest stats exclude sample Hall of Fame entries and explicitly mark authoritative: false
    const mockLocalScores: ScoreEntry[] = [
      {
        id: 'sample_1',
        playerName: 'ArcadeBot',
        score: 999999,
        lines: 200,
        level: 20,
        mode: 'marathon',
        timeMs: 300_000,
        date: '2026-12-01',
        isSample: true,
        isLocalPlayer: false,
      },
      {
        id: 'local_1',
        playerName: 'Guest',
        score: 1200,
        lines: 12,
        level: 2,
        mode: 'marathon',
        timeMs: 45_000,
        date: '2026-12-05',
        isLocalPlayer: true,
      },
      {
        id: 'local_2',
        playerName: 'Guest',
        score: 2800,
        lines: 24,
        level: 3,
        mode: 'marathon',
        timeMs: 85_000,
        date: '2026-12-05',
        isLocalPlayer: true,
      },
    ];
    const localSummary = computeLocalModeStats(mockLocalScores);
    expect(localSummary.authoritative).toBe(false);
    expect(localSummary.totalLocalGames).toBe(2);
    expect(localSummary.byMode.marathon.bestScore).toBe(2800);
    expect(localSummary.byMode.marathon.averageScore).toBe(2000);
    expect(localSummary.byMode.marathon.medianScore).toBe(2000);
  });
});

describe('v2.0 FE-013 — Cosmetic-Only Shop & Atomic Earned-Coin Purchase', () => {
  it('enforces cosmetic-only policy, atomic earned-coin spend, ownership check on equip, and ledger reconciliation', () => {
    // Every cosmetic item must explicitly have gameplayAdvantage === false
    expect(COSMETIC_SHOP_CATALOGUE.length).toBeGreaterThanOrEqual(8);
    expect(COSMETIC_SHOP_CATALOGUE.every((item) => item.gameplayAdvantage === false)).toBe(true);

    const wallet = new MemoryCoinWalletStore();
    const progression = new MemoryProgressionStore(wallet);

    // Attempting to purchase with 0 balance fails cleanly
    const broke = progression.purchaseCosmetic({
      userId: 'uid_shop',
      itemId: 'cos_skin_crystal', // 45 Coins
      idempotencyKey: 'buy_broke_1',
    });
    expect(broke.ok).toBe(false);
    expect(broke.reason).toBe('INSUFFICIENT_COINS');

    // Attempting to equip an unowned cosmetic is rejected
    const unownedEquip = progression.equipCosmetic({
      userId: 'uid_shop',
      category: 'block_skin',
      applyKey: 'crystal',
    });
    expect(unownedEquip.ok).toBe(false);
    expect(unownedEquip.reason).toBe('COSMETIC_NOT_OWNED');

    // Earn 100 Gold Coins through verified achievements (not paid currency!)
    progression.recordVerifiedRun({
      userId: 'uid_shop',
      sessionId: 'sess_shop_earn',
      mode: 'marathon',
      verifiedScore: 25_000,
      verifiedLines: 110,
      elapsedMs: 300_000,
      quads: 4,
      tSpins: 1,
      maxCombo: 4,
      revived: false,
      isSprint40Complete: false,
      isUltra2MComplete: false,
    });
    progression.claimAchievementReward({
      userId: 'uid_shop',
      achievementId: 'ach_high_scorer_20k', // +50 coins
      idempotencyKey: 'earn_50',
    });
    progression.claimAchievementReward({
      userId: 'uid_shop',
      achievementId: 'ach_century_clear_100', // +35 coins
      idempotencyKey: 'earn_35',
    });
    expect(wallet.getWallet('uid_shop').balance).toBe(85);

    // Purchase Crystal Bevel Skin (45 Coins) -> balance becomes 40
    const buy = progression.purchaseCosmetic({
      userId: 'uid_shop',
      itemId: 'cos_skin_crystal',
      idempotencyKey: 'buy_crystal_1',
    });
    expect(buy.ok).toBe(true);
    expect(buy.balance).toBe(40);
    expect(buy.snapshot.ownedCosmetics).toContain('cos_skin_crystal');

    // Idempotent retry does not double-charge
    const buyRetry = progression.purchaseCosmetic({
      userId: 'uid_shop',
      itemId: 'cos_skin_crystal',
      idempotencyKey: 'buy_crystal_1',
    });
    expect(buyRetry.ok).toBe(true);
    expect(buyRetry.duplicate).toBe(true);
    expect(wallet.getWallet('uid_shop').balance).toBe(40);

    // Second purchase with new key rejected as already owned
    const buyDup = progression.purchaseCosmetic({
      userId: 'uid_shop',
      itemId: 'cos_skin_crystal',
      idempotencyKey: 'buy_crystal_2',
    });
    expect(buyDup.ok).toBe(false);
    expect(buyDup.reason).toBe('COSMETIC_ALREADY_OWNED');

    // Equip owned skin succeeds and persists
    const equip = progression.equipCosmetic({
      userId: 'uid_shop',
      category: 'block_skin',
      applyKey: 'crystal',
    });
    expect(equip.ok).toBe(true);
    expect(equip.snapshot.equippedCosmetics.blockSkin).toBe('crystal');

    // Full append-only ledger reconciles cleanly
    const shopWallet = wallet.getWallet('uid_shop');
    expect(shopWallet.balance).toBe(40);
    expect(shopWallet.transactions.reduce((sum, tx) => sum + tx.amount, 0)).toBe(shopWallet.balance);
  });
});

describe('v2.0 FE-014 — Deterministic Personal-Best Ghost & Phase 5 Leaderboard Cycles', () => {
  it('records deterministic PB ghost checkpoints and evaluates ahead/tied/behind pace deltas', () => {
    const placements = Array.from({ length: 20 }, (_, i) => ({
      seq: i,
      pieceType: 'I' as const,
      rotation: 0 as const,
      x: 3,
      y: 18,
      usedHold: false,
      isTSpin: false,
      elapsedMs: (i + 1) * 5000,
    }));

    const checkpoints = buildGhostCheckpointsFromRun({
      placements,
      finalScore: 8000,
      finalLines: 40,
      finalElapsedMs: 100_000,
    });
    expect(checkpoints[0]).toEqual({ elapsedMs: 0, pieces: 0, lines: 0, score: 0 });
    expect(checkpoints[checkpoints.length - 1].lines).toBe(40);
    expect(checkpoints[checkpoints.length - 1].elapsedMs).toBe(100_000);

    const sprintGhost = {
      mode: 'sprint' as const,
      sessionId: 'sess_pb_1',
      verified: true,
      finalScore: 8000,
      finalLines: 40,
      finalElapsedMs: 100_000,
      recordedAtMs: Date.now(),
      checkpoints,
    };

    // Sprint PB comparison: faster time beats existing PB; <40 lines never replaces Sprint PB
    expect(isBetterGhostRun('sprint', { score: 7000, lines: 40, elapsedMs: 90_000 }, sprintGhost)).toBe(true);
    expect(isBetterGhostRun('sprint', { score: 9000, lines: 40, elapsedMs: 110_000 }, sprintGhost)).toBe(false);
    expect(isBetterGhostRun('sprint', { score: 9000, lines: 38, elapsedMs: 50_000 }, sprintGhost)).toBe(false);
    expect(isBetterGhostRun('zen', { score: 50_000, lines: 100, elapsedMs: 100_000 }, null)).toBe(false);

    // At 50,000ms (halfway), ghost expects 20 lines
    const ahead = evaluateGhostPaceDelta({
      ghost: sprintGhost,
      currentElapsedMs: 50_000,
      currentLines: 24,
      currentScore: 4800,
    });
    expect(ahead?.status).toBe('ahead');
    expect(ahead?.linesDelta).toBe(4);
    expect(ahead?.summaryLabel).toContain('+4L ahead');

    const behind = evaluateGhostPaceDelta({
      ghost: sprintGhost,
      currentElapsedMs: 50_000,
      currentLines: 17,
      currentScore: 3000,
    });
    expect(behind?.status).toBe('behind');
    expect(behind?.linesDelta).toBe(-3);
  });

  it('computes exact UTC Weekly (ISO Monday 00:00) and Monthly (1st 00:00) leaderboard cycle boundaries', () => {
    // Saturday, Dec 5, 2026 14:30 UTC -> ISO week starts Monday, Nov 30, 2026 00:00 UTC
    const nowMs = Date.UTC(2026, 11, 5, 14, 30, 0);

    const weekly = getLeaderboardCycleWindow('weekly', nowMs);
    expect(weekly.startMs).toBe(Date.UTC(2026, 10, 30, 0, 0, 0));
    expect(weekly.endMs).toBe(Date.UTC(2026, 11, 7, 0, 0, 0));
    expect(isTimestampInCycle(Date.UTC(2026, 10, 30, 0, 0, 0), weekly)).toBe(true);
    expect(isTimestampInCycle(Date.UTC(2026, 10, 29, 23, 59, 59), weekly)).toBe(false);

    const monthly = getLeaderboardCycleWindow('monthly', nowMs);
    expect(monthly.startMs).toBe(Date.UTC(2026, 11, 1, 0, 0, 0));
    expect(monthly.endMs).toBe(Date.UTC(2027, 0, 1, 0, 0, 0));
    expect(isTimestampInCycle(Date.UTC(2026, 11, 1, 0, 0, 0), monthly)).toBe(true);
    expect(isTimestampInCycle(Date.UTC(2026, 10, 30, 23, 59, 59), monthly)).toBe(false);

    const allTime = getLeaderboardCycleWindow('all_time', nowMs);
    expect(isTimestampInCycle(Date.UTC(2020, 0, 1), allTime)).toBe(true);
  });

  it('records privacy-safe allowlisted telemetry & structured health snapshot (TR-013)', () => {
    expect(ALLOWED_TELEMETRY_EVENTS.has('replay_verified')).toBe(true);
    const before = observability.getAnalyticsSummary().counters.game_started;
    observability.record('game_started', { mode: 'marathon' });
    const after = observability.getAnalyticsSummary().counters.game_started;
    expect(after).toBe(before + 1);

    const health = observability.getHealthSnapshot();
    expect(health.ok).toBe(true);
    expect(typeof health.version).toBe('string');
    expect(typeof health.uptimeSec).toBe('number');
    expect(ACHIEVEMENT_CATALOGUE.length).toBeGreaterThanOrEqual(10);
  });
});
