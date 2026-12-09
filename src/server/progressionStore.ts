/**
 * Blocato® Arcade - Durable Server-Authoritative Progression, Achievements,
 * Daily Missions, Personal Statistics, Cosmetic Inventory & Personal-Best Ghost Store
 * (v2.0 Phases 4 & 5: FE-009, FE-010, FE-012, FE-013, FE-014, TR-003)
 *
 * Guarantees:
 * - Achievements, Daily Missions, Personal Statistics, and PB Ghost records update ONLY
 *   from server-verified runs (never client-asserted totals).
 * - Achievement & Daily Mission reward claims are strictly idempotent and timezone-safe (UTC).
 * - Cosmetic purchases deduct earned Gold Coins atomically via `DurableCoinWalletStore`
 *   with zero gameplay advantage and zero paid currency.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { resolveDurableStorePath } from './durableStorageConfig.ts';
import type { GameMode, ThemeId } from '../types/tetris.ts';
import {
  ACHIEVEMENT_CATALOGUE,
  COSMETIC_SHOP_CATALOGUE,
  DAILY_MISSIONS_TIMEZONE,
  ENGAGEMENT_CONFIG_VERSION,
  getRotatingDailyMissions,
  type AchievementCategory,
  type CosmeticBlockSkinId,
  type CosmeticBoardEffectId,
  type CosmeticShopItem,
} from '../config/engagementConfig.ts';
import { formatDateKeyInTimezone } from '../utils/gameplayEnhancements.ts';
import {
  isBetterGhostRun,
  type PersonalBestGhostRecord,
} from '../utils/leaderboardCycles.ts';
import {
  coinWalletStore as defaultWalletStore,
  type DurableCoinWalletStore,
} from './coinWalletStore.ts';

export interface VerifiedModeStats {
  gamesPlayed: number;
  totalScore: number;
  bestScore: number;
  averageScore: number;
  medianScore: number;
  totalLines: number;
  totalDurationMs: number;
  bestSprintMs: number | null;
  sprintCompletions: number;
  quads: number;
  tSpins: number;
  maxCombo: number;
  revivedRuns: number;
}

export interface AchievementProgressView {
  id: string;
  name: string;
  description: string;
  category: AchievementCategory;
  target: number;
  currentValue: number;
  comparison: 'gte' | 'lte';
  rewardCoins: number;
  rewardXp: number;
  unlocked: boolean;
  unlockedAtMs: number | null;
  claimed: boolean;
  claimedAtMs: number | null;
}

export interface DailyMissionProgressView {
  id: string;
  title: string;
  description: string;
  target: number;
  currentValue: number;
  rewardCoins: number;
  rewardXp: number;
  completed: boolean;
  claimed: boolean;
  claimedAtMs: number | null;
  utcDateKey: string;
  resetLabel: string;
}

export interface CosmeticLoadout {
  theme: ThemeId | null;
  blockSkin: CosmeticBlockSkinId;
  boardEffect: CosmeticBoardEffectId;
}

export interface CosmeticShopItemView extends CosmeticShopItem {
  owned: boolean;
  equipped: boolean;
}

export interface ProgressionSnapshot {
  userId: string;
  authoritative: true;
  configVersion: string;
  totalXp: number;
  totalVerifiedGames: number;
  totalVerifiedLines: number;
  utcDateKey: string;
  resetTimezone: string;
  statsByMode: Record<'marathon' | 'sprint' | 'ultra', VerifiedModeStats>;
  achievements: AchievementProgressView[];
  dailyMissions: DailyMissionProgressView[];
  ownedCosmetics: string[];
  equippedCosmetics: CosmeticLoadout;
  cosmeticShop: CosmeticShopItemView[];
  personalBestGhosts: Partial<Record<'marathon' | 'sprint' | 'ultra', PersonalBestGhostRecord>>;
}

export interface RecordVerifiedRunInput {
  userId: string;
  sessionId: string;
  mode: GameMode;
  verifiedScore: number;
  verifiedLines: number;
  elapsedMs: number;
  quads: number;
  tSpins: number;
  maxCombo: number;
  revived: boolean;
  isSprint40Complete: boolean;
  isUltra2MComplete: boolean;
  ghostCandidate?: PersonalBestGhostRecord | null;
  nowMs?: number;
}

export interface RecordVerifiedRunOutcome {
  recorded: boolean;
  duplicate: boolean;
  newlyUnlockedAchievements: AchievementProgressView[];
  updatedPersonalBestGhost: boolean;
  snapshot: ProgressionSnapshot;
}

interface StoredModeStats {
  gamesPlayed: number;
  totalScore: number;
  bestScore: number;
  recentScores: number[];
  totalLines: number;
  totalDurationMs: number;
  bestSprintMs: number | null;
  sprintCompletions: number;
  quads: number;
  tSpins: number;
  maxCombo: number;
  revivedRuns: number;
}

interface StoredDailyCounters {
  gamesCompleted: number;
  linesCleared: number;
  scoreAccumulated: number;
  quadsCleared: number;
  sprintCompleted: number;
  ultraCompleted: number;
  claimedMissions: Record<string, { claimedAtMs: number; transactionId: string; idempotencyKey?: string }>;
}

interface UserProgressionRecord {
  xp: number;
  recordedSessions: string[];
  statsByMode: Record<'marathon' | 'sprint' | 'ultra', StoredModeStats>;
  unlockedAchievements: Record<string, { unlockedAtMs: number; sessionId: string }>;
  claimedAchievements: Record<string, { claimedAtMs: number; transactionId: string; idempotencyKey?: string }>;
  dailyByUtcDate: Record<string, StoredDailyCounters>;
  ownedCosmetics: string[];
  ownedCosmeticKeys?: Record<string, string>;
  equippedCosmetics: CosmeticLoadout;
  personalBestGhosts: Partial<Record<'marathon' | 'sprint' | 'ultra', PersonalBestGhostRecord>>;
}

interface PersistedProgressionState {
  version: 1;
  users: Record<string, UserProgressionRecord>;
}

const MAX_RECENT_SCORES = 100;
const MAX_RECORDED_SESSIONS = 400;

function emptyModeStats(): StoredModeStats {
  return {
    gamesPlayed: 0,
    totalScore: 0,
    bestScore: 0,
    recentScores: [],
    totalLines: 0,
    totalDurationMs: 0,
    bestSprintMs: null,
    sprintCompletions: 0,
    quads: 0,
    tSpins: 0,
    maxCombo: 0,
    revivedRuns: 0,
  };
}

function emptyDailyCounters(): StoredDailyCounters {
  return {
    gamesCompleted: 0,
    linesCleared: 0,
    scoreAccumulated: 0,
    quadsCleared: 0,
    sprintCompleted: 0,
    ultraCompleted: 0,
    claimedMissions: {},
  };
}

function emptyUserRecord(): UserProgressionRecord {
  return {
    xp: 0,
    recordedSessions: [],
    statsByMode: {
      marathon: emptyModeStats(),
      sprint: emptyModeStats(),
      ultra: emptyModeStats(),
    },
    unlockedAchievements: {},
    claimedAchievements: {},
    dailyByUtcDate: {},
    ownedCosmetics: [],
    ownedCosmeticKeys: {},
    equippedCosmetics: {
      theme: null,
      blockSkin: 'standard',
      boardEffect: 'none',
    },
    personalBestGhosts: {},
  };
}

function computeMedian(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function toModeStatsView(s: StoredModeStats): VerifiedModeStats {
  return {
    gamesPlayed: s.gamesPlayed,
    totalScore: s.totalScore,
    bestScore: s.bestScore,
    averageScore: s.gamesPlayed > 0 ? Math.round(s.totalScore / s.gamesPlayed) : 0,
    medianScore: computeMedian(s.recentScores),
    totalLines: s.totalLines,
    totalDurationMs: s.totalDurationMs,
    bestSprintMs: s.bestSprintMs,
    sprintCompletions: s.sprintCompletions,
    quads: s.quads,
    tSpins: s.tSpins,
    maxCombo: s.maxCombo,
    revivedRuns: s.revivedRuns,
  };
}

function getOrCreateUser(state: PersistedProgressionState, userId: string): UserProgressionRecord {
  if (!state.users[userId]) {
    state.users[userId] = emptyUserRecord();
  }
  return state.users[userId];
}

function getAggregateMetricValue(rec: UserProgressionRecord, metric: string): number {
  const m = rec.statsByMode.marathon;
  const s = rec.statsByMode.sprint;
  const u = rec.statsByMode.ultra;

  switch (metric) {
    case 'games_completed':
      return m.gamesPlayed + s.gamesPlayed + u.gamesPlayed;
    case 'total_lines':
      return m.totalLines + s.totalLines + u.totalLines;
    case 'best_score':
      return Math.max(m.bestScore, s.bestScore, u.bestScore);
    case 'sprint_best_ms':
      return s.bestSprintMs ?? 0;
    case 'ultra_completed':
      return u.gamesPlayed;
    case 'quads_total':
      return m.quads + s.quads + u.quads;
    case 'tspins_total':
      return m.tSpins + s.tSpins + u.tSpins;
    case 'max_combo':
      return Math.max(m.maxCombo, s.maxCombo, u.maxCombo);
    default:
      return 0;
  }
}

function isAchievementSatisfied(
  rec: UserProgressionRecord,
  metric: string,
  target: number,
  comparison: 'gte' | 'lte'
): boolean {
  const value = getAggregateMetricValue(rec, metric);
  if (comparison === 'lte') {
    return value > 0 && value <= target;
  }
  return value >= target;
}

function getDailyMetricValue(counters: StoredDailyCounters, metric: string): number {
  switch (metric) {
    case 'daily_games_completed':
      return counters.gamesCompleted;
    case 'daily_lines_cleared':
      return counters.linesCleared;
    case 'daily_score_accumulated':
      return counters.scoreAccumulated;
    case 'daily_quads_cleared':
      return counters.quadsCleared;
    case 'daily_sprint_completed':
      return counters.sprintCompleted;
    case 'daily_ultra_completed':
      return counters.ultraCompleted;
    default:
      return 0;
  }
}

function buildSnapshot(
  state: PersistedProgressionState,
  userId: string,
  nowMs: number
): ProgressionSnapshot {
  const rec = state.users[userId] || emptyUserRecord();
  const utcDateKey = formatDateKeyInTimezone(nowMs, DAILY_MISSIONS_TIMEZONE);
  const dailyCounters = rec.dailyByUtcDate[utcDateKey] || emptyDailyCounters();
  const activeMissions = getRotatingDailyMissions(utcDateKey);

  const achievements: AchievementProgressView[] = ACHIEVEMENT_CATALOGUE.map((def) => {
    const unlockedInfo = rec.unlockedAchievements[def.id];
    const claimedInfo = rec.claimedAchievements[def.id];
    const currentValue = getAggregateMetricValue(rec, def.metric);
    return {
      id: def.id,
      name: def.name,
      description: def.description,
      category: def.category,
      target: def.target,
      currentValue,
      comparison: def.comparison,
      rewardCoins: def.rewardCoins,
      rewardXp: def.rewardXp,
      unlocked: Boolean(unlockedInfo),
      unlockedAtMs: unlockedInfo?.unlockedAtMs ?? null,
      claimed: Boolean(claimedInfo),
      claimedAtMs: claimedInfo?.claimedAtMs ?? null,
    };
  });

  const dailyMissions: DailyMissionProgressView[] = activeMissions.map((m) => {
    const currentValue = getDailyMetricValue(dailyCounters, m.metric);
    const claimedInfo = dailyCounters.claimedMissions[m.id];
    return {
      id: m.id,
      title: m.title,
      description: m.description,
      target: m.target,
      currentValue: Math.min(m.target, currentValue),
      rewardCoins: m.rewardCoins,
      rewardXp: m.rewardXp,
      completed: currentValue >= m.target,
      claimed: Boolean(claimedInfo),
      claimedAtMs: claimedInfo?.claimedAtMs ?? null,
      utcDateKey,
      resetLabel: `Resets 00:00 ${DAILY_MISSIONS_TIMEZONE}`,
    };
  });

  const ownedSet = new Set(rec.ownedCosmetics);
  const cosmeticShop: CosmeticShopItemView[] = COSMETIC_SHOP_CATALOGUE.map((item) => {
    const owned = ownedSet.has(item.id);
    const equipped =
      (item.category === 'theme' && rec.equippedCosmetics.theme === item.applyKey) ||
      (item.category === 'block_skin' && rec.equippedCosmetics.blockSkin === item.applyKey) ||
      (item.category === 'board_effect' && rec.equippedCosmetics.boardEffect === item.applyKey);
    return {
      ...item,
      owned,
      equipped,
    };
  });

  const marathon = toModeStatsView(rec.statsByMode.marathon);
  const sprint = toModeStatsView(rec.statsByMode.sprint);
  const ultra = toModeStatsView(rec.statsByMode.ultra);

  return {
    userId,
    authoritative: true,
    configVersion: ENGAGEMENT_CONFIG_VERSION,
    totalXp: rec.xp,
    totalVerifiedGames: marathon.gamesPlayed + sprint.gamesPlayed + ultra.gamesPlayed,
    totalVerifiedLines: marathon.totalLines + sprint.totalLines + ultra.totalLines,
    utcDateKey,
    resetTimezone: DAILY_MISSIONS_TIMEZONE,
    statsByMode: { marathon, sprint, ultra },
    achievements,
    dailyMissions,
    ownedCosmetics: [...rec.ownedCosmetics],
    equippedCosmetics: { ...rec.equippedCosmetics },
    cosmeticShop,
    personalBestGhosts: { ...rec.personalBestGhosts },
  };
}

function recordVerifiedRunInState(
  state: PersistedProgressionState,
  input: RecordVerifiedRunInput
): { outcome: RecordVerifiedRunOutcome; dirty: boolean } {
  const nowMs = input.nowMs ?? Date.now();
  if (input.mode === 'zen') {
    return {
      outcome: {
        recorded: false,
        duplicate: false,
        newlyUnlockedAchievements: [],
        updatedPersonalBestGhost: false,
        snapshot: buildSnapshot(state, input.userId, nowMs),
      },
      dirty: false,
    };
  }

  const rec = getOrCreateUser(state, input.userId);
  if (rec.recordedSessions.includes(input.sessionId)) {
    return {
      outcome: {
        recorded: false,
        duplicate: true,
        newlyUnlockedAchievements: [],
        updatedPersonalBestGhost: false,
        snapshot: buildSnapshot(state, input.userId, nowMs),
      },
      dirty: false,
    };
  }

  const modeKey = input.mode;
  const stats = rec.statsByMode[modeKey];
  const safeScore = Math.max(0, Math.round(input.verifiedScore));
  const safeLines = Math.max(0, Math.round(input.verifiedLines));
  const safeElapsedMs = Math.max(0, Math.round(input.elapsedMs));
  const safeQuads = Math.max(0, Math.round(input.quads));
  const safeTSpins = Math.max(0, Math.round(input.tSpins));
  const safeMaxCombo = Math.max(0, Math.round(input.maxCombo));

  stats.gamesPlayed += 1;
  stats.totalScore += safeScore;
  stats.bestScore = Math.max(stats.bestScore, safeScore);
  stats.recentScores.push(safeScore);
  if (stats.recentScores.length > MAX_RECENT_SCORES) {
    stats.recentScores.shift();
  }
  stats.totalLines += safeLines;
  stats.totalDurationMs += safeElapsedMs;
  stats.quads += safeQuads;
  stats.tSpins += safeTSpins;
  stats.maxCombo = Math.max(stats.maxCombo, safeMaxCombo);
  if (input.revived) {
    stats.revivedRuns += 1;
  }
  if (modeKey === 'sprint' && input.isSprint40Complete && safeLines >= 40) {
    stats.sprintCompletions += 1;
    if (stats.bestSprintMs === null || safeElapsedMs < stats.bestSprintMs) {
      stats.bestSprintMs = safeElapsedMs;
    }
  }

  // Update UTC daily mission counters (FE-010)
  const utcDateKey = formatDateKeyInTimezone(nowMs, DAILY_MISSIONS_TIMEZONE);
  if (!rec.dailyByUtcDate[utcDateKey]) {
    rec.dailyByUtcDate[utcDateKey] = emptyDailyCounters();
  }
  const daily = rec.dailyByUtcDate[utcDateKey];
  daily.gamesCompleted += 1;
  daily.linesCleared += safeLines;
  daily.scoreAccumulated += safeScore;
  daily.quadsCleared += safeQuads;
  if (modeKey === 'sprint' && input.isSprint40Complete) {
    daily.sprintCompleted += 1;
  }
  if (modeKey === 'ultra' && input.isUltra2MComplete) {
    daily.ultraCompleted += 1;
  }

  // Prune old daily keys beyond 14 days to keep durable store compact
  const allDays = Object.keys(rec.dailyByUtcDate).sort();
  if (allDays.length > 14) {
    for (const oldKey of allDays.slice(0, allDays.length - 14)) {
      delete rec.dailyByUtcDate[oldKey];
    }
  }

  // Evaluate newly unlocked achievements (FE-009)
  const newlyUnlockedIds: string[] = [];
  for (const def of ACHIEVEMENT_CATALOGUE) {
    if (rec.unlockedAchievements[def.id]) continue;
    if (isAchievementSatisfied(rec, def.metric, def.target, def.comparison)) {
      rec.unlockedAchievements[def.id] = {
        unlockedAtMs: nowMs,
        sessionId: input.sessionId,
      };
      newlyUnlockedIds.push(def.id);
    }
  }

  // Base verified run XP
  rec.xp += Math.min(200, 15 + safeLines * 2);

  // Update Personal-Best Ghost if better (FE-014)
  let updatedPersonalBestGhost = false;
  if (input.ghostCandidate && input.ghostCandidate.checkpoints.length >= 2) {
    const existingGhost = rec.personalBestGhosts[modeKey] || null;
    if (
      isBetterGhostRun(
        modeKey,
        { score: safeScore, lines: safeLines, elapsedMs: safeElapsedMs },
        existingGhost
      )
    ) {
      rec.personalBestGhosts[modeKey] = {
        ...input.ghostCandidate,
        mode: modeKey,
        sessionId: input.sessionId,
        verified: true,
        finalScore: safeScore,
        finalLines: safeLines,
        finalElapsedMs: safeElapsedMs,
        recordedAtMs: nowMs,
      };
      updatedPersonalBestGhost = true;
    }
  }

  rec.recordedSessions.push(input.sessionId);
  if (rec.recordedSessions.length > MAX_RECORDED_SESSIONS) {
    rec.recordedSessions.shift();
  }

  const snapshot = buildSnapshot(state, input.userId, nowMs);
  const newlyUnlockedAchievements = snapshot.achievements.filter((a) =>
    newlyUnlockedIds.includes(a.id)
  );

  return {
    outcome: {
      recorded: true,
      duplicate: false,
      newlyUnlockedAchievements,
      updatedPersonalBestGhost,
      snapshot,
    },
    dirty: true,
  };
}

export interface ClaimRewardResult {
  ok: boolean;
  reason?: string;
  creditedCoins?: number;
  creditedXp?: number;
  balance?: number;
  duplicate?: boolean;
  snapshot: ProgressionSnapshot;
}

export interface PurchaseCosmeticResult {
  ok: boolean;
  reason?: string;
  balance?: number;
  priceCoins?: number;
  duplicate?: boolean;
  snapshot: ProgressionSnapshot;
}

export interface EquipCosmeticResult {
  ok: boolean;
  reason?: string;
  snapshot: ProgressionSnapshot;
}

export interface DurableProgressionStore {
  getProgression(userId: string, nowMs?: number): ProgressionSnapshot;
  recordVerifiedRun(input: RecordVerifiedRunInput): RecordVerifiedRunOutcome;
  claimAchievementReward(params: {
    userId: string;
    achievementId: string;
    idempotencyKey: string;
    walletStore?: DurableCoinWalletStore;
    nowMs?: number;
  }): ClaimRewardResult;
  claimDailyMissionReward(params: {
    userId: string;
    missionId: string;
    idempotencyKey: string;
    walletStore?: DurableCoinWalletStore;
    nowMs?: number;
  }): ClaimRewardResult;
  purchaseCosmetic(params: {
    userId: string;
    itemId: string;
    idempotencyKey: string;
    walletStore?: DurableCoinWalletStore;
    nowMs?: number;
  }): PurchaseCosmeticResult;
  equipCosmetic(params: {
    userId: string;
    category: 'theme' | 'block_skin' | 'board_effect';
    applyKey: string | null;
    nowMs?: number;
  }): EquipCosmeticResult;
  grantCosmeticReward(params: {
    userId: string;
    itemId: string;
    sourceKey: string;
    nowMs?: number;
  }): { granted: boolean; alreadyOwned: boolean; snapshot: ProgressionSnapshot };
}

function claimAchievementInState(
  state: PersistedProgressionState,
  params: {
    userId: string;
    achievementId: string;
    idempotencyKey: string;
    walletStore: DurableCoinWalletStore;
    nowMs: number;
  }
): { result: ClaimRewardResult; dirty: boolean } {
  const def = ACHIEVEMENT_CATALOGUE.find((a) => a.id === params.achievementId);
  if (!def) {
    return {
      result: {
        ok: false,
        reason: 'ACHIEVEMENT_NOT_FOUND',
        snapshot: buildSnapshot(state, params.userId, params.nowMs),
      },
      dirty: false,
    };
  }

  const rec = getOrCreateUser(state, params.userId);
  if (!rec.unlockedAchievements[def.id]) {
    return {
      result: {
        ok: false,
        reason: 'ACHIEVEMENT_NOT_UNLOCKED',
        snapshot: buildSnapshot(state, params.userId, params.nowMs),
      },
      dirty: false,
    };
  }

  const existingClaim = rec.claimedAchievements[def.id];
  if (existingClaim) {
    const wallet = params.walletStore.getWallet(params.userId, params.nowMs);
    if (existingClaim.idempotencyKey && existingClaim.idempotencyKey === params.idempotencyKey) {
      return {
        result: {
          ok: true,
          creditedCoins: 0,
          creditedXp: 0,
          balance: wallet.balance,
          duplicate: true,
          snapshot: buildSnapshot(state, params.userId, params.nowMs),
        },
        dirty: false,
      };
    }
    return {
      result: {
        ok: false,
        reason: 'ACHIEVEMENT_ALREADY_CLAIMED',
        balance: wallet.balance,
        snapshot: buildSnapshot(state, params.userId, params.nowMs),
      },
      dirty: false,
    };
  }

  const credit = params.walletStore.creditProgramRewardAtomically({
    userId: params.userId,
    sessionId: rec.unlockedAchievements[def.id].sessionId,
    idempotencyKey: `ach_${def.id}_${params.idempotencyKey}`,
    type: 'achievement_reward',
    amount: def.rewardCoins,
    referenceId: def.id,
    label: `Achievement: ${def.name}`,
    nowMs: params.nowMs,
  });

  if (!credit.ok || !credit.transaction) {
    return {
      result: {
        ok: false,
        reason: 'WALLET_CREDIT_FAILED',
        snapshot: buildSnapshot(state, params.userId, params.nowMs),
      },
      dirty: false,
    };
  }

  rec.claimedAchievements[def.id] = {
    claimedAtMs: params.nowMs,
    transactionId: credit.transaction.transactionId,
    idempotencyKey: params.idempotencyKey,
  };
  rec.xp += def.rewardXp;

  return {
    result: {
      ok: true,
      creditedCoins: credit.creditedCoins,
      creditedXp: def.rewardXp,
      balance: credit.balance,
      duplicate: credit.duplicate,
      snapshot: buildSnapshot(state, params.userId, params.nowMs),
    },
    dirty: true,
  };
}

function claimDailyMissionInState(
  state: PersistedProgressionState,
  params: {
    userId: string;
    missionId: string;
    idempotencyKey: string;
    walletStore: DurableCoinWalletStore;
    nowMs: number;
  }
): { result: ClaimRewardResult; dirty: boolean } {
  const utcDateKey = formatDateKeyInTimezone(params.nowMs, DAILY_MISSIONS_TIMEZONE);
  const activeMissions = getRotatingDailyMissions(utcDateKey);
  const def = activeMissions.find((m) => m.id === params.missionId);
  if (!def) {
    return {
      result: {
        ok: false,
        reason: 'MISSION_NOT_ACTIVE_TODAY',
        snapshot: buildSnapshot(state, params.userId, params.nowMs),
      },
      dirty: false,
    };
  }

  const rec = getOrCreateUser(state, params.userId);
  const daily = rec.dailyByUtcDate[utcDateKey] || emptyDailyCounters();
  const currentVal = getDailyMetricValue(daily, def.metric);
  if (currentVal < def.target) {
    return {
      result: {
        ok: false,
        reason: 'MISSION_NOT_COMPLETED',
        snapshot: buildSnapshot(state, params.userId, params.nowMs),
      },
      dirty: false,
    };
  }

  const existingMissionClaim = daily.claimedMissions[def.id];
  if (existingMissionClaim) {
    const wallet = params.walletStore.getWallet(params.userId, params.nowMs);
    if (
      existingMissionClaim.idempotencyKey &&
      existingMissionClaim.idempotencyKey === params.idempotencyKey
    ) {
      return {
        result: {
          ok: true,
          creditedCoins: 0,
          creditedXp: 0,
          balance: wallet.balance,
          duplicate: true,
          snapshot: buildSnapshot(state, params.userId, params.nowMs),
        },
        dirty: false,
      };
    }
    return {
      result: {
        ok: false,
        reason: 'MISSION_ALREADY_CLAIMED',
        balance: wallet.balance,
        snapshot: buildSnapshot(state, params.userId, params.nowMs),
      },
      dirty: false,
    };
  }

  const credit = params.walletStore.creditProgramRewardAtomically({
    userId: params.userId,
    sessionId: `daily_${utcDateKey}_${def.id}`,
    idempotencyKey: `mis_${utcDateKey}_${def.id}_${params.idempotencyKey}`,
    type: 'mission_reward',
    amount: def.rewardCoins,
    referenceId: `${utcDateKey}:${def.id}`,
    label: `Daily Mission: ${def.title}`,
    nowMs: params.nowMs,
  });

  if (!credit.ok || !credit.transaction) {
    return {
      result: {
        ok: false,
        reason: 'WALLET_CREDIT_FAILED',
        snapshot: buildSnapshot(state, params.userId, params.nowMs),
      },
      dirty: false,
    };
  }

  rec.dailyByUtcDate[utcDateKey] = daily;
  daily.claimedMissions[def.id] = {
    claimedAtMs: params.nowMs,
    transactionId: credit.transaction.transactionId,
    idempotencyKey: params.idempotencyKey,
  };
  rec.xp += def.rewardXp;

  return {
    result: {
      ok: true,
      creditedCoins: credit.creditedCoins,
      creditedXp: def.rewardXp,
      balance: credit.balance,
      duplicate: credit.duplicate,
      snapshot: buildSnapshot(state, params.userId, params.nowMs),
    },
    dirty: true,
  };
}

function purchaseCosmeticInState(
  state: PersistedProgressionState,
  params: {
    userId: string;
    itemId: string;
    idempotencyKey: string;
    walletStore: DurableCoinWalletStore;
    nowMs: number;
  }
): { result: PurchaseCosmeticResult; dirty: boolean } {
  const item = COSMETIC_SHOP_CATALOGUE.find((c) => c.id === params.itemId);
  if (!item) {
    return {
      result: {
        ok: false,
        reason: 'COSMETIC_NOT_FOUND',
        snapshot: buildSnapshot(state, params.userId, params.nowMs),
      },
      dirty: false,
    };
  }

  const rec = getOrCreateUser(state, params.userId);
  if (!rec.ownedCosmeticKeys) {
    rec.ownedCosmeticKeys = {};
  }
  if (rec.ownedCosmetics.includes(item.id)) {
    const wallet = params.walletStore.getWallet(params.userId, params.nowMs);
    if (rec.ownedCosmeticKeys[item.id] === params.idempotencyKey) {
      return {
        result: {
          ok: true,
          balance: wallet.balance,
          priceCoins: item.priceCoins,
          duplicate: true,
          snapshot: buildSnapshot(state, params.userId, params.nowMs),
        },
        dirty: false,
      };
    }
    return {
      result: {
        ok: false,
        reason: 'COSMETIC_ALREADY_OWNED',
        balance: wallet.balance,
        priceCoins: item.priceCoins,
        snapshot: buildSnapshot(state, params.userId, params.nowMs),
      },
      dirty: false,
    };
  }

  const spend = params.walletStore.spendCosmeticAtomically({
    userId: params.userId,
    itemId: item.id,
    itemName: item.name,
    idempotencyKey: params.idempotencyKey,
    priceCoins: item.priceCoins,
    nowMs: params.nowMs,
  });

  if (!spend.ok) {
    return {
      result: {
        ok: false,
        reason: spend.reason,
        balance: spend.balance,
        priceCoins: item.priceCoins,
        snapshot: buildSnapshot(state, params.userId, params.nowMs),
      },
      dirty: false,
    };
  }

  if (!rec.ownedCosmetics.includes(item.id)) {
    rec.ownedCosmetics.push(item.id);
  }
  rec.ownedCosmeticKeys[item.id] = params.idempotencyKey;

  return {
    result: {
      ok: true,
      balance: spend.balance,
      priceCoins: item.priceCoins,
      duplicate: spend.duplicate,
      snapshot: buildSnapshot(state, params.userId, params.nowMs),
    },
    dirty: true,
  };
}

function equipCosmeticInState(
  state: PersistedProgressionState,
  params: {
    userId: string;
    category: 'theme' | 'block_skin' | 'board_effect';
    applyKey: string | null;
    nowMs: number;
  }
): { result: EquipCosmeticResult; dirty: boolean } {
  const rec = getOrCreateUser(state, params.userId);

  // Allow resetting back to built-in default at any time
  if (params.category === 'block_skin' && (params.applyKey === 'standard' || !params.applyKey)) {
    rec.equippedCosmetics.blockSkin = 'standard';
    return {
      result: { ok: true, snapshot: buildSnapshot(state, params.userId, params.nowMs) },
      dirty: true,
    };
  }
  if (params.category === 'board_effect' && (params.applyKey === 'none' || !params.applyKey)) {
    rec.equippedCosmetics.boardEffect = 'none';
    return {
      result: { ok: true, snapshot: buildSnapshot(state, params.userId, params.nowMs) },
      dirty: true,
    };
  }
  if (params.category === 'theme' && !params.applyKey) {
    rec.equippedCosmetics.theme = null;
    return {
      result: { ok: true, snapshot: buildSnapshot(state, params.userId, params.nowMs) },
      dirty: true,
    };
  }

  const item = COSMETIC_SHOP_CATALOGUE.find(
    (c) => c.category === params.category && c.applyKey === params.applyKey
  );
  if (!item || !rec.ownedCosmetics.includes(item.id)) {
    return {
      result: {
        ok: false,
        reason: 'COSMETIC_NOT_OWNED',
        snapshot: buildSnapshot(state, params.userId, params.nowMs),
      },
      dirty: false,
    };
  }

  if (item.category === 'theme') {
    rec.equippedCosmetics.theme = item.applyKey as ThemeId;
  } else if (item.category === 'block_skin') {
    rec.equippedCosmetics.blockSkin = item.applyKey as CosmeticBlockSkinId;
  } else if (item.category === 'board_effect') {
    rec.equippedCosmetics.boardEffect = item.applyKey as CosmeticBoardEffectId;
  }

  return {
    result: { ok: true, snapshot: buildSnapshot(state, params.userId, params.nowMs) },
    dirty: true,
  };
}

export class MemoryProgressionStore implements DurableProgressionStore {
  private state: PersistedProgressionState = { version: 1, users: {} };
  private readonly walletStore: DurableCoinWalletStore;

  constructor(walletStore: DurableCoinWalletStore = defaultWalletStore) {
    this.walletStore = walletStore;
  }

  getProgression(userId: string, nowMs = Date.now()): ProgressionSnapshot {
    return buildSnapshot(this.state, userId, nowMs);
  }

  recordVerifiedRun(input: RecordVerifiedRunInput): RecordVerifiedRunOutcome {
    return recordVerifiedRunInState(this.state, input).outcome;
  }

  claimAchievementReward(params: {
    userId: string;
    achievementId: string;
    idempotencyKey: string;
    walletStore?: DurableCoinWalletStore;
    nowMs?: number;
  }) {
    return claimAchievementInState(this.state, {
      ...params,
      walletStore: params.walletStore || this.walletStore,
      nowMs: params.nowMs ?? Date.now(),
    }).result;
  }

  claimDailyMissionReward(params: {
    userId: string;
    missionId: string;
    idempotencyKey: string;
    walletStore?: DurableCoinWalletStore;
    nowMs?: number;
  }) {
    return claimDailyMissionInState(this.state, {
      ...params,
      walletStore: params.walletStore || this.walletStore,
      nowMs: params.nowMs ?? Date.now(),
    }).result;
  }

  purchaseCosmetic(params: {
    userId: string;
    itemId: string;
    idempotencyKey: string;
    walletStore?: DurableCoinWalletStore;
    nowMs?: number;
  }) {
    return purchaseCosmeticInState(this.state, {
      ...params,
      walletStore: params.walletStore || this.walletStore,
      nowMs: params.nowMs ?? Date.now(),
    }).result;
  }

  equipCosmetic(params: {
    userId: string;
    category: 'theme' | 'block_skin' | 'board_effect';
    applyKey: string | null;
    nowMs?: number;
  }) {
    return equipCosmeticInState(this.state, {
      ...params,
      nowMs: params.nowMs ?? Date.now(),
    }).result;
  }

  grantCosmeticReward(params: {
    userId: string;
    itemId: string;
    sourceKey: string;
    nowMs?: number;
  }) {
    const nowMs = params.nowMs ?? Date.now();
    const rec = getOrCreateUser(this.state, params.userId);
    if (!rec.ownedCosmeticKeys) rec.ownedCosmeticKeys = {};
    if (rec.ownedCosmetics.includes(params.itemId)) {
      return { granted: false, alreadyOwned: true, snapshot: buildSnapshot(this.state, params.userId, nowMs) };
    }
    rec.ownedCosmetics.push(params.itemId);
    rec.ownedCosmeticKeys[params.itemId] = params.sourceKey;
    return { granted: true, alreadyOwned: false, snapshot: buildSnapshot(this.state, params.userId, nowMs) };
  }
}

export class FileBackedProgressionStore implements DurableProgressionStore {
  private readonly filePath: string;
  private readonly lockPath: string;
  private readonly walletStore: DurableCoinWalletStore;

  constructor(
    optionsOrPath?: string | { filePath?: string; walletStore?: DurableCoinWalletStore },
    walletStoreArg?: DurableCoinWalletStore
  ) {
    const resolvedPath =
      typeof optionsOrPath === 'string' ? optionsOrPath : optionsOrPath?.filePath;
    this.filePath = resolveDurableStorePath({
      envVar: 'PROGRESSION_STORE_PATH',
      defaultFileName: 'blocato-arcade-progression-store.json',
      explicitPath: resolvedPath,
    });
    this.lockPath = `${this.filePath}.lock`;
    this.walletStore =
      walletStoreArg ||
      (typeof optionsOrPath === 'object' ? optionsOrPath?.walletStore : undefined) ||
      defaultWalletStore;
  }

  private ensureDirectory(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private acquireLock(timeoutMs = 2000): void {
    this.ensureDirectory();
    const deadline = Date.now() + timeoutMs;
    const staleThresholdMs = 5000;
    while (true) {
      try {
        const fd = fs.openSync(this.lockPath, 'wx');
        fs.writeSync(fd, `${process.pid}:${Date.now()}`);
        fs.closeSync(fd);
        return;
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err;
        try {
          const stat = fs.statSync(this.lockPath);
          if (Date.now() - stat.mtimeMs > staleThresholdMs) {
            fs.unlinkSync(this.lockPath);
            continue;
          }
        } catch {
          continue;
        }
        if (Date.now() > deadline) {
          throw new Error('Timed out acquiring progression store lock.');
        }
        if (typeof SharedArrayBuffer !== 'undefined') {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
        }
      }
    }
  }

  private releaseLock(): void {
    try {
      fs.unlinkSync(this.lockPath);
    } catch {
      // ignore
    }
  }

  private readStateUnsafe(): PersistedProgressionState {
    if (!fs.existsSync(this.filePath)) {
      return { version: 1, users: {} };
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw.trim()) return { version: 1, users: {} };
      const parsed = JSON.parse(raw) as PersistedProgressionState;
      return {
        version: 1,
        users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
      };
    } catch {
      return { version: 1, users: {} };
    }
  }

  private writeStateAtomicUnsafe(state: PersistedProgressionState): void {
    this.ensureDirectory();
    const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  private withTransaction<T>(fn: (state: PersistedProgressionState) => { result: T; dirty: boolean }): T {
    this.acquireLock();
    try {
      const state = this.readStateUnsafe();
      const { result, dirty } = fn(state);
      if (dirty) {
        this.writeStateAtomicUnsafe(state);
      }
      return result;
    } finally {
      this.releaseLock();
    }
  }

  getProgression(userId: string, nowMs = Date.now()): ProgressionSnapshot {
    return this.withTransaction((state) => ({
      result: buildSnapshot(state, userId, nowMs),
      dirty: false,
    }));
  }

  recordVerifiedRun(input: RecordVerifiedRunInput): RecordVerifiedRunOutcome {
    return this.withTransaction((state) => {
      const { outcome, dirty } = recordVerifiedRunInState(state, input);
      return { result: outcome, dirty };
    });
  }

  claimAchievementReward(params: {
    userId: string;
    achievementId: string;
    idempotencyKey: string;
    walletStore?: DurableCoinWalletStore;
    nowMs?: number;
  }) {
    return this.withTransaction((state) =>
      claimAchievementInState(state, {
        ...params,
        walletStore: params.walletStore || this.walletStore,
        nowMs: params.nowMs ?? Date.now(),
      })
    );
  }

  claimDailyMissionReward(params: {
    userId: string;
    missionId: string;
    idempotencyKey: string;
    walletStore?: DurableCoinWalletStore;
    nowMs?: number;
  }) {
    return this.withTransaction((state) =>
      claimDailyMissionInState(state, {
        ...params,
        walletStore: params.walletStore || this.walletStore,
        nowMs: params.nowMs ?? Date.now(),
      })
    );
  }

  purchaseCosmetic(params: {
    userId: string;
    itemId: string;
    idempotencyKey: string;
    walletStore?: DurableCoinWalletStore;
    nowMs?: number;
  }) {
    return this.withTransaction((state) =>
      purchaseCosmeticInState(state, {
        ...params,
        walletStore: params.walletStore || this.walletStore,
        nowMs: params.nowMs ?? Date.now(),
      })
    );
  }

  equipCosmetic(params: {
    userId: string;
    category: 'theme' | 'block_skin' | 'board_effect';
    applyKey: string | null;
    nowMs?: number;
  }) {
    return this.withTransaction((state) =>
      equipCosmeticInState(state, {
        ...params,
        nowMs: params.nowMs ?? Date.now(),
      })
    );
  }

  grantCosmeticReward(params: {
    userId: string;
    itemId: string;
    sourceKey: string;
    nowMs?: number;
  }) {
    const nowMs = params.nowMs ?? Date.now();
    return this.withTransaction((state) => {
      const rec = getOrCreateUser(state, params.userId);
      if (!rec.ownedCosmeticKeys) rec.ownedCosmeticKeys = {};
      if (rec.ownedCosmetics.includes(params.itemId)) {
        return {
          result: { granted: false, alreadyOwned: true, snapshot: buildSnapshot(state, params.userId, nowMs) },
          dirty: false,
        };
      }
      rec.ownedCosmetics.push(params.itemId);
      rec.ownedCosmeticKeys[params.itemId] = params.sourceKey;
      return {
        result: { granted: true, alreadyOwned: false, snapshot: buildSnapshot(state, params.userId, nowMs) },
        dirty: true,
      };
    });
  }
}

export const progressionStore = new FileBackedProgressionStore();
