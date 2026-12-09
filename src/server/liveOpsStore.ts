/**
 * Blocato® Arcade - Durable Server-Authoritative v2.1 Live-Ops & Daily Engagement Store
 *
 * Implements Section 16–23 of Complete Product Requirements v2.1:
 * - FE-020: Daily Lucky Draw Circle (server CSPRNG, published odds, 1 free spin/day IST, idempotent)
 * - FE-021: Six-Day Sign-In & Verified Play Streak (verified run required, grace day disabled, IST reset)
 * - FE-023: Treasure Trail Linear Milestone Path (non-skippable, cumulative verified activity)
 * - FE-024: Weekly Asynchronous Tournaments (Marathon, Sprint 40L, Ultra 2M; best-result policy, deterministic tie-breaks)
 * - FE-026: Block Collection Album & Cosmetic Sets (non-competitive showcase badges)
 * - FE-027: Weekend / Seasonal Individual Events (server-scheduled, idempotent claims)
 * - FE-028: Server-Authoritative Player Level & Profile Privacy Controls
 *
 * Uses exclusive lockfile + atomic temp-file rename for durability across restarts & multi-instance concurrency.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { StoreCorruptionError, resolveDurableStorePath } from './durableStorageConfig.ts';
import type { GameMode } from '../types/tetris.ts';
import {
  COSMETIC_SHOP_CATALOGUE,
} from '../config/engagementConfig.ts';
import {
  APPROVED_PRODUCTION_LIVE_OPS_CONFIG,
  COSMETIC_COLLECTION_SETS,
  COSMETIC_UNLOCK_SOURCES,
  DAILY_LIVE_OPS_ACCOUNT_COIN_CAP,
  DAILY_LUCKY_DRAW_CONFIG,
  DEFAULT_PROFILE_PRIVACY,
  LIVE_OPS_APPROVAL_STATUS,
  LIVE_OPS_CONFIG_VERSION,
  LIVE_OPS_TIMEZONE,
  LUCKY_DRAW_TOTAL_WEIGHT,
  SIX_DAY_STREAK_CONFIG,
  TREASURE_TRAIL_CONFIG,
  WEEKLY_TOURNAMENT_CONFIG,
  computePlayerLevelFromXp,
  evaluateLiveOpsProductionGate,
  getIstDateKey,
  getIstWeeklyTournamentWindow,
  getNextIstMidnightMs,
  getPreviousDateKey,
  getSeasonalEventsForTimestamp,
  getTournamentRewardForRank,
  type LiveOpsProductionConfigBundle,
  type LiveOpsProductionGateResult,
  type LuckyDrawBand,
  type PlayerLevelSummary,
  type ProfilePrivacySettings,
  type RewardConfigApprovalStatus,
  type SeasonalEventDefinition,
  type TournamentMode,
} from '../config/liveOpsConfig.ts';
import {
  coinWalletStore as defaultWalletStore,
  type DurableCoinWalletStore,
} from './coinWalletStore.ts';
import {
  progressionStore as defaultProgressionStore,
  type DurableProgressionStore,
} from './progressionStore.ts';
import { observability } from './observability.ts';

// ============================================================================
// Public Snapshot & Outcome Types
// ============================================================================

export interface LuckyDrawRecord {
  drawId: string;
  istDateKey: string;
  bandId: string;
  label: string;
  coins: number;
  probabilityPct: number;
  configVersion: string;
  transactionId: string;
  idempotencyKey: string;
  createdAtMs: number;
}

export type DailyRewardsApplicationStatus =
  | 'available'
  | 'already_claimed'
  | 'not_yet_eligible'
  | 'temporarily_unavailable'
  | 'configuration_disabled';

export interface LuckyDrawView {
  version: string;
  approvalStatus: RewardConfigApprovalStatus;
  timezone: typeof LIVE_OPS_TIMEZONE;
  istDateKey: string;
  nextResetAtMs: number;
  canSpinToday: boolean;
  todayDraw: LuckyDrawRecord | null;
  bands: readonly LuckyDrawBand[];
  history: LuckyDrawRecord[];
  paidSpinsAllowed: false;
  isDemoMode: boolean;
  disabledReason: string | null;
}

export interface StreakDayView {
  day: 1 | 2 | 3 | 4 | 5 | 6;
  label: string;
  coins: number;
  xp: number;
  isCycleBonus?: boolean;
  unlocked: boolean;
  claimed: boolean;
  claimedAtMs: number | null;
}

export interface SixDayStreakView {
  version: string;
  approvalStatus: typeof LIVE_OPS_APPROVAL_STATUS;
  timezone: typeof LIVE_OPS_TIMEZONE;
  istDateKey: string;
  nextResetAtMs: number;
  cycleNumber: number;
  currentStreakDay: number; // 0..6
  qualifiedToday: boolean;
  lastQualifiedIstDate: string | null;
  allowGraceDay: false;
  requireQualifyingVerifiedRun: true;
  days: StreakDayView[];
}

export interface TreasureTrailNodeView {
  step: number;
  id: string;
  title: string;
  description: string;
  metric: string;
  target: number;
  currentValue: number;
  rewardCoins: number;
  rewardXp: number;
  rewardCosmeticId?: string;
  rewardBadgeId?: string;
  rewardBadgeLabel?: string;
  unlocked: boolean;
  claimable: boolean; // linear non-skippable: unlocked && previous claimed && !claimed
  claimed: boolean;
  claimedAtMs: number | null;
}

export interface TreasureTrailView {
  version: string;
  approvalStatus: typeof LIVE_OPS_APPROVAL_STATUS;
  completedSteps: number;
  totalSteps: number;
  nodes: TreasureTrailNodeView[];
}

export interface TournamentEntryRecord {
  userId: string;
  playerName: string;
  mode: TournamentMode;
  sessionId: string;
  score: number;
  lines: number;
  elapsedMs: number;
  completed40L: boolean;
  revived: boolean;
  recordedAtMs: number;
}

export interface TournamentRankedEntry extends TournamentEntryRecord {
  rank: number;
  rewardTierLabel: string;
  rewardCoins: number;
  rewardXp: number;
}

export interface WeeklyTournamentView {
  tournamentId: string;
  weekId: string;
  mode: TournamentMode;
  timezone: typeof LIVE_OPS_TIMEZONE;
  startAtMs: number;
  endAtMs: number;
  freezeAtMs: number;
  label: string;
  publicationState: 'active' | 'frozen' | 'finalized';
  tieBreakRule: string;
  revivedDisclosureText: string;
  participantCount: number;
  topEntries: TournamentRankedEntry[];
  playerEntry: TournamentRankedEntry | null;
  playerRewardClaimed: boolean;
  canClaimReward: boolean;
}

export interface SeasonalEventView extends SeasonalEventDefinition {
  currentValue: number;
  completed: boolean;
  claimed: boolean;
  claimedAtMs: number | null;
}

export interface CollectionAlbumItemView {
  id: string;
  name: string;
  description: string;
  category: 'theme' | 'block_skin' | 'board_effect';
  applyKey: string;
  previewSwatches: readonly [string, string, string];
  owned: boolean;
  equipped: boolean;
  unlockSource: string;
  gameplayAdvantage: false;
}

export interface CollectionSetView {
  id: string;
  name: string;
  description: string;
  ownedCount: number;
  totalCount: number;
  completed: boolean;
  completionBadgeId: string;
  completionBadgeName: string;
  rewardCoins: 0;
  items: CollectionAlbumItemView[];
}

export interface CollectionAlbumView {
  ownedCount: number;
  totalCount: number;
  sets: CollectionSetView[];
  earnedSetBadges: { id: string; name: string }[];
}

export interface LiveOpsSnapshot {
  userId: string;
  authoritative: true;
  configVersion: string;
  approvalStatus: RewardConfigApprovalStatus;
  timezone: typeof LIVE_OPS_TIMEZONE;
  istDateKey: string;
  dailyCoinCap: number;
  dailyCoinsIssuedToday: number;
  dailyRewardsStatus: DailyRewardsApplicationStatus;
  dailyRewardsReasonCode: string | null;
  productionGate: LiveOpsProductionGateResult;
  luckyDraw: LuckyDrawView;
  streak: SixDayStreakView;
  treasureTrail: TreasureTrailView;
  tournaments: WeeklyTournamentView[];
  seasonalEvents: SeasonalEventView[];
  collectionAlbum: CollectionAlbumView;
  playerLevel: PlayerLevelSummary;
  earnedBadges: { id: string; label: string; earnedAtMs: number }[];
  profilePrivacy: ProfilePrivacySettings;
}

export interface SpinLuckyDrawResult {
  ok: boolean;
  reason?: string;
  draw?: LuckyDrawRecord;
  balance?: number;
  duplicate?: boolean;
  snapshot: LiveOpsSnapshot;
}

export interface ClaimLiveOpsRewardResult {
  ok: boolean;
  reason?: string;
  creditedCoins?: number;
  creditedXp?: number;
  grantedCosmeticId?: string;
  grantedBadgeId?: string;
  cycleRolledOver?: boolean;
  rank?: number;
  balance?: number;
  duplicate?: boolean;
  snapshot: LiveOpsSnapshot;
}

export interface RecordLiveOpsRunInput {
  userId: string;
  playerName?: string;
  sessionId: string;
  mode: GameMode;
  verifiedScore: number;
  verifiedLines: number;
  elapsedMs: number;
  isSprint40Complete: boolean;
  revived: boolean;
  nowMs?: number;
}

// ============================================================================
// Internal Persisted Schema
// ============================================================================

interface StoredStreakState {
  cycleNumber: number;
  currentStreakDay: number;
  lastQualifiedIstDate: string | null;
  unlockedDays: Record<number, { unlockedAtMs: number; sessionId: string }>;
  claimedDays: Record<number, { claimedAtMs: number; transactionId: string; idempotencyKey: string }>;
}

interface StoredUserLiveOps {
  bonusXp: number;
  drawByIstDate: Record<string, LuckyDrawRecord>;
  drawHistory: LuckyDrawRecord[];
  streak: StoredStreakState;
  claimedTrailSteps: Record<string, { claimedAtMs: number; transactionId: string; idempotencyKey: string }>;
  eventProgress: Record<string, { value: number; sessionIds: string[] }>;
  claimedEvents: Record<string, { claimedAtMs: number; transactionId: string; idempotencyKey: string }>;
  claimedTournaments: Record<string, { claimedAtMs: number; transactionId: string; idempotencyKey: string; rank: number }>;
  dailyIssuedCoinsByIstDate: Record<string, number>;
  earnedBadges: { id: string; label: string; earnedAtMs: number }[];
  profilePrivacy: ProfilePrivacySettings;
  processedRunSessions: string[];
}

interface StoredTournament {
  tournamentId: string;
  weekId: string;
  mode: TournamentMode;
  startAtMs: number;
  endAtMs: number;
  freezeAtMs: number;
  label: string;
  publicationState: 'active' | 'frozen' | 'finalized';
  finalizedAtMs?: number;
  entriesByUser: Record<string, TournamentEntryRecord>;
  finalizedRanks?: Record<string, number>;
}

interface PersistedLiveOpsState {
  version: 1;
  users: Record<string, StoredUserLiveOps>;
  tournaments: Record<string, StoredTournament>;
}

const MAX_DRAW_HISTORY = 40;
const MAX_PROCESSED_RUNS = 400;

function emptyUserLiveOps(): StoredUserLiveOps {
  return {
    bonusXp: 0,
    drawByIstDate: {},
    drawHistory: [],
    streak: {
      cycleNumber: 1,
      currentStreakDay: 0,
      lastQualifiedIstDate: null,
      unlockedDays: {},
      claimedDays: {},
    },
    claimedTrailSteps: {},
    eventProgress: {},
    claimedEvents: {},
    claimedTournaments: {},
    dailyIssuedCoinsByIstDate: {},
    earnedBadges: [],
    profilePrivacy: { ...DEFAULT_PROFILE_PRIVACY },
    processedRunSessions: [],
  };
}

function getOrCreateUser(state: PersistedLiveOpsState, userId: string): StoredUserLiveOps {
  if (!state.users[userId]) {
    state.users[userId] = emptyUserLiveOps();
  }
  return state.users[userId];
}

function makeTournamentId(weekId: string, mode: TournamentMode): string {
  return `tourn_${weekId}_${mode}`;
}

function getOrCreateTournament(
  state: PersistedLiveOpsState,
  mode: TournamentMode,
  nowMs: number
): StoredTournament {
  const win = getIstWeeklyTournamentWindow(nowMs);
  const tid = makeTournamentId(win.weekId, mode);
  if (!state.tournaments[tid]) {
    state.tournaments[tid] = {
      tournamentId: tid,
      weekId: win.weekId,
      mode,
      startAtMs: win.startAtMs,
      endAtMs: win.endAtMs,
      freezeAtMs: win.freezeAtMs,
      label: win.label,
      publicationState: 'active',
      entriesByUser: {},
    };
  }
  return state.tournaments[tid];
}

function isBetterTournamentEntry(
  mode: TournamentMode,
  candidate: TournamentEntryRecord,
  existing: TournamentEntryRecord | undefined
): boolean {
  if (!existing) return true;
  if (mode === 'sprint') {
    if (!candidate.completed40L) return false;
    if (!existing.completed40L) return true;
    if (candidate.elapsedMs !== existing.elapsedMs) return candidate.elapsedMs < existing.elapsedMs;
    if (candidate.score !== existing.score) return candidate.score > existing.score;
    return candidate.recordedAtMs < existing.recordedAtMs;
  }
  if (candidate.score !== existing.score) return candidate.score > existing.score;
  if (candidate.lines !== existing.lines) return candidate.lines > existing.lines;
  return candidate.recordedAtMs < existing.recordedAtMs;
}

export function sortTournamentEntriesDeterministic(
  mode: TournamentMode,
  entries: TournamentEntryRecord[]
): TournamentEntryRecord[] {
  return [...entries].sort((a, b) => {
    if (mode === 'sprint') {
      if (a.elapsedMs !== b.elapsedMs) return a.elapsedMs - b.elapsedMs;
      if (b.score !== a.score) return b.score - a.score;
      if (a.recordedAtMs !== b.recordedAtMs) return a.recordedAtMs - b.recordedAtMs;
      return a.userId.localeCompare(b.userId);
    }
    if (b.score !== a.score) return b.score - a.score;
    if (b.lines !== a.lines) return b.lines - a.lines;
    if (a.recordedAtMs !== b.recordedAtMs) return a.recordedAtMs - b.recordedAtMs;
    return a.userId.localeCompare(b.userId);
  });
}

function selectWeightedLuckyDrawBand(
  bands: readonly LuckyDrawBand[],
  rollOverride?: number
): LuckyDrawBand {
  const effectiveBands = bands.length > 0 ? bands : DAILY_LUCKY_DRAW_CONFIG.bands;
  const totalWeight = effectiveBands.reduce((sum, b) => sum + b.weight, 0) || LUCKY_DRAW_TOTAL_WEIGHT;
  const roll =
    typeof rollOverride === 'number' && Number.isInteger(rollOverride)
      ? ((rollOverride % totalWeight) + totalWeight) % totalWeight
      : crypto.randomInt(0, totalWeight);
  let cumulative = 0;
  for (const band of effectiveBands) {
    cumulative += band.weight;
    if (roll < cumulative) {
      return band;
    }
  }
  return effectiveBands[0];
}

function getTrailMetricValue(
  metric: string,
  prog: ReturnType<DurableProgressionStore['getProgression']>
): number {
  switch (metric) {
    case 'verified_games':
      return prog.totalVerifiedGames;
    case 'verified_lines':
      return prog.totalVerifiedLines;
    case 'best_verified_score':
      return Math.max(
        prog.statsByMode.marathon.bestScore,
        prog.statsByMode.sprint.bestScore,
        prog.statsByMode.ultra.bestScore
      );
    case 'achievements_unlocked':
      return prog.achievements.filter((a) => a.unlocked).length;
    default:
      return 0;
  }
}

function buildTournamentView(
  t: StoredTournament,
  userId: string,
  userRec: StoredUserLiveOps,
  nowMs: number
): WeeklyTournamentView {
  const effectiveState: 'active' | 'frozen' | 'finalized' =
    t.publicationState === 'finalized'
      ? 'finalized'
      : nowMs > t.freezeAtMs
      ? 'frozen'
      : 'active';

  const sorted = sortTournamentEntriesDeterministic(t.mode, Object.values(t.entriesByUser));
  const ranked: TournamentRankedEntry[] = sorted.map((entry, idx) => {
    const rank = t.finalizedRanks?.[entry.userId] ?? idx + 1;
    const tier = getTournamentRewardForRank(rank);
    return {
      ...entry,
      rank,
      rewardTierLabel: tier.label,
      rewardCoins: tier.coins,
      rewardXp: tier.xp,
    };
  });

  const playerEntry = ranked.find((r) => r.userId === userId) || null;
  const playerRewardClaimed = Boolean(userRec.claimedTournaments[t.tournamentId]);

  return {
    tournamentId: t.tournamentId,
    weekId: t.weekId,
    mode: t.mode,
    timezone: LIVE_OPS_TIMEZONE,
    startAtMs: t.startAtMs,
    endAtMs: t.endAtMs,
    freezeAtMs: t.freezeAtMs,
    label: t.label,
    publicationState: effectiveState,
    tieBreakRule: WEEKLY_TOURNAMENT_CONFIG.tieBreakRules[t.mode],
    revivedDisclosureText: WEEKLY_TOURNAMENT_CONFIG.revivedDisclosureText,
    participantCount: ranked.length,
    topEntries: ranked.slice(0, 25),
    playerEntry,
    playerRewardClaimed,
    canClaimReward: effectiveState === 'finalized' && Boolean(playerEntry) && !playerRewardClaimed,
  };
}

interface LiveOpsGateOptions {
  productionConfig?: LiveOpsProductionConfigBundle | null;
  env?: Record<string, string | undefined>;
}

function buildLiveOpsSnapshot(
  state: PersistedLiveOpsState,
  userId: string,
  progressionStore: DurableProgressionStore,
  nowMs: number,
  gateOptions?: LiveOpsGateOptions
): LiveOpsSnapshot {
  const rec = state.users[userId] || emptyUserLiveOps();
  const prog = progressionStore.getProgression(userId, nowMs);
  const istDateKey = getIstDateKey(nowMs);
  const nextResetAtMs = getNextIstMidnightMs(nowMs);
  const dailyCoinsIssuedToday = rec.dailyIssuedCoinsByIstDate[istDateKey] || 0;

  const productionConfig =
    gateOptions?.productionConfig !== undefined
      ? gateOptions.productionConfig
      : APPROVED_PRODUCTION_LIVE_OPS_CONFIG;
  const productionGate = evaluateLiveOpsProductionGate(
    productionConfig,
    gateOptions?.env,
    nowMs
  );

  // FE-020 / DEV-094 / DEV-096 / DEV-097 / AT-RWD-001 / AT-RWD-002:
  // Never expose illustrative odds in production; compute explicit application status.
  const todayDraw = rec.drawByIstDate[istDateKey] || null;
  const activeBands: readonly LuckyDrawBand[] = !productionGate.enabled
    ? []
    : productionConfig?.luckyDrawBands ?? DAILY_LUCKY_DRAW_CONFIG.bands;

  let dailyRewardsStatus: DailyRewardsApplicationStatus;
  let dailyRewardsReasonCode: string | null = null;
  if (!productionGate.enabled) {
    dailyRewardsStatus = 'configuration_disabled';
    dailyRewardsReasonCode = productionGate.reason || 'UNAPPROVED_PRODUCTION_REWARD_CONFIG';
  } else if (todayDraw) {
    dailyRewardsStatus = 'already_claimed';
    dailyRewardsReasonCode = 'LUCKY_DRAW_ALREADY_CLAIMED_TODAY';
  } else if (dailyCoinsIssuedToday >= DAILY_LIVE_OPS_ACCOUNT_COIN_CAP) {
    dailyRewardsStatus = 'not_yet_eligible';
    dailyRewardsReasonCode = 'DAILY_ENGAGEMENT_COIN_CAP_REACHED';
  } else {
    dailyRewardsStatus = 'available';
    dailyRewardsReasonCode = null;
  }

  const luckyDraw: LuckyDrawView = {
    version: productionGate.configVersion || DAILY_LUCKY_DRAW_CONFIG.version,
    approvalStatus: productionGate.approvalStatus,
    timezone: DAILY_LUCKY_DRAW_CONFIG.timezone,
    istDateKey,
    nextResetAtMs,
    canSpinToday:
      productionGate.enabled &&
      !todayDraw &&
      dailyCoinsIssuedToday < DAILY_LIVE_OPS_ACCOUNT_COIN_CAP,
    todayDraw,
    bands: activeBands,
    history: rec.drawHistory.slice(0, 15),
    paidSpinsAllowed: false,
    isDemoMode: productionGate.isDemoMode,
    disabledReason: productionGate.enabled ? null : productionGate.reason,
  };

  // FE-021 6-Day Streak View (inspect missed-day display without mutating state)
  const prevIstDate = getPreviousDateKey(istDateKey);
  const streakActiveOrToday =
    rec.streak.lastQualifiedIstDate === istDateKey ||
    rec.streak.lastQualifiedIstDate === prevIstDate;
  const effectiveStreakDay = streakActiveOrToday ? rec.streak.currentStreakDay : 0;
  const streakDays: StreakDayView[] = SIX_DAY_STREAK_CONFIG.days.map((d) => {
    const unlocked = streakActiveOrToday && Boolean(rec.streak.unlockedDays[d.day]);
    const claimedInfo = streakActiveOrToday ? rec.streak.claimedDays[d.day] : undefined;
    return {
      ...d,
      unlocked,
      claimed: Boolean(claimedInfo),
      claimedAtMs: claimedInfo?.claimedAtMs ?? null,
    };
  });
  const streak: SixDayStreakView = {
    version: SIX_DAY_STREAK_CONFIG.version,
    approvalStatus: SIX_DAY_STREAK_CONFIG.approvalStatus,
    timezone: SIX_DAY_STREAK_CONFIG.timezone,
    istDateKey,
    nextResetAtMs,
    cycleNumber: rec.streak.cycleNumber,
    currentStreakDay: effectiveStreakDay,
    qualifiedToday: rec.streak.lastQualifiedIstDate === istDateKey,
    lastQualifiedIstDate: rec.streak.lastQualifiedIstDate,
    allowGraceDay: false,
    requireQualifyingVerifiedRun: true,
    days: streakDays,
  };

  // FE-023 Treasure Trail View (strictly linear non-skippable)
  const trailNodes: TreasureTrailNodeView[] = [];
  let prevClaimed = true;
  for (const node of TREASURE_TRAIL_CONFIG.nodes) {
    const currentValue = getTrailMetricValue(node.metric, prog);
    const unlocked = currentValue >= node.target;
    const claimedInfo = rec.claimedTrailSteps[node.id];
    const claimed = Boolean(claimedInfo);
    const claimable = unlocked && prevClaimed && !claimed;
    trailNodes.push({
      step: node.step,
      id: node.id,
      title: node.title,
      description: node.description,
      metric: node.metric,
      target: node.target,
      currentValue: Math.min(node.target, currentValue),
      rewardCoins: node.rewardCoins,
      rewardXp: node.rewardXp,
      rewardCosmeticId: node.rewardCosmeticId,
      rewardBadgeId: node.rewardBadgeId,
      rewardBadgeLabel: node.rewardBadgeLabel,
      unlocked,
      claimable,
      claimed,
      claimedAtMs: claimedInfo?.claimedAtMs ?? null,
    });
    prevClaimed = claimed;
  }
  const treasureTrail: TreasureTrailView = {
    version: TREASURE_TRAIL_CONFIG.version,
    approvalStatus: TREASURE_TRAIL_CONFIG.approvalStatus,
    completedSteps: trailNodes.filter((n) => n.claimed).length,
    totalSteps: trailNodes.length,
    nodes: trailNodes,
  };

  // FE-024 Weekly Tournaments View (current IST week + any finalized past tournaments with player entry)
  const currentWeek = getIstWeeklyTournamentWindow(nowMs);
  const tournaments: WeeklyTournamentView[] = WEEKLY_TOURNAMENT_CONFIG.eligibleModes.map((mode) => {
    const tid = makeTournamentId(currentWeek.weekId, mode);
    const stored: StoredTournament = state.tournaments[tid] || {
      tournamentId: tid,
      weekId: currentWeek.weekId,
      mode,
      startAtMs: currentWeek.startAtMs,
      endAtMs: currentWeek.endAtMs,
      freezeAtMs: currentWeek.freezeAtMs,
      label: currentWeek.label,
      publicationState: 'active',
      entriesByUser: {},
    };
    return buildTournamentView(stored, userId, rec, nowMs);
  });

  // Also include any previously finalized tournaments where the player participated and hasn't claimed yet
  for (const stored of Object.values(state.tournaments)) {
    if (stored.weekId !== currentWeek.weekId && stored.entriesByUser[userId]) {
      tournaments.push(buildTournamentView(stored, userId, rec, nowMs));
    }
  }

  // FE-027 Seasonal / Weekend Events View
  const activeDefs = getSeasonalEventsForTimestamp(nowMs);
  const seasonalEvents: SeasonalEventView[] = activeDefs.map((evt) => {
    const progress = rec.eventProgress[evt.id]?.value || 0;
    const claimedInfo = rec.claimedEvents[evt.id];
    return {
      ...evt,
      currentValue: Math.min(evt.target, progress),
      completed: progress >= evt.target,
      claimed: Boolean(claimedInfo),
      claimedAtMs: claimedInfo?.claimedAtMs ?? null,
    };
  });

  // FE-026 Block Collection Album & Cosmetic Sets
  const ownedSet = new Set(prog.ownedCosmetics);
  const albumItemById = new Map<string, CollectionAlbumItemView>();
  for (const item of COSMETIC_SHOP_CATALOGUE) {
    const owned = ownedSet.has(item.id);
    const equipped =
      (item.category === 'theme' && prog.equippedCosmetics.theme === item.applyKey) ||
      (item.category === 'block_skin' && prog.equippedCosmetics.blockSkin === item.applyKey) ||
      (item.category === 'board_effect' && prog.equippedCosmetics.boardEffect === item.applyKey);
    albumItemById.set(item.id, {
      id: item.id,
      name: item.name,
      description: item.description,
      category: item.category,
      applyKey: item.applyKey,
      previewSwatches: item.previewSwatches,
      owned,
      equipped,
      unlockSource: COSMETIC_UNLOCK_SOURCES[item.id] || 'Earned-Coin Shop',
      gameplayAdvantage: false,
    });
  }

  const earnedSetBadges: { id: string; name: string }[] = [];
  const sets: CollectionSetView[] = COSMETIC_COLLECTION_SETS.map((s) => {
    const items = s.itemIds
      .map((id) => albumItemById.get(id))
      .filter((x): x is CollectionAlbumItemView => Boolean(x));
    const ownedCount = items.filter((i) => i.owned).length;
    const completed = ownedCount === items.length && items.length > 0;
    if (completed) {
      earnedSetBadges.push({ id: s.completionBadgeId, name: s.completionBadgeName });
    }
    return {
      id: s.id,
      name: s.name,
      description: s.description,
      ownedCount,
      totalCount: items.length,
      completed,
      completionBadgeId: s.completionBadgeId,
      completionBadgeName: s.completionBadgeName,
      rewardCoins: 0,
      items,
    };
  });

  const collectionAlbum: CollectionAlbumView = {
    ownedCount: prog.ownedCosmetics.length,
    totalCount: COSMETIC_SHOP_CATALOGUE.length,
    sets,
    earnedSetBadges,
  };

  // FE-028 Server-Authoritative Player Level
  const playerLevel = computePlayerLevelFromXp(prog.totalXp + rec.bonusXp);

  return {
    userId,
    authoritative: true,
    configVersion: productionGate.configVersion || LIVE_OPS_CONFIG_VERSION,
    approvalStatus: productionGate.approvalStatus,
    timezone: LIVE_OPS_TIMEZONE,
    istDateKey,
    dailyCoinCap: DAILY_LIVE_OPS_ACCOUNT_COIN_CAP,
    dailyCoinsIssuedToday,
    dailyRewardsStatus,
    dailyRewardsReasonCode,
    productionGate,
    luckyDraw,
    streak,
    treasureTrail,
    tournaments,
    seasonalEvents,
    collectionAlbum,
    playerLevel,
    earnedBadges: [...rec.earnedBadges],
    profilePrivacy: { ...rec.profilePrivacy },
  };
}

// ============================================================================
// Pure State Transitions
// ============================================================================

function checkDailyCap(rec: StoredUserLiveOps, istDateKey: string, nextCoins: number): boolean {
  const used = rec.dailyIssuedCoinsByIstDate[istDateKey] || 0;
  return used + nextCoins <= DAILY_LIVE_OPS_ACCOUNT_COIN_CAP;
}

function recordDailyCapUsage(rec: StoredUserLiveOps, istDateKey: string, coins: number): void {
  rec.dailyIssuedCoinsByIstDate[istDateKey] =
    (rec.dailyIssuedCoinsByIstDate[istDateKey] || 0) + coins;
  const keys = Object.keys(rec.dailyIssuedCoinsByIstDate).sort();
  if (keys.length > 14) {
    for (const oldKey of keys.slice(0, keys.length - 14)) {
      delete rec.dailyIssuedCoinsByIstDate[oldKey];
    }
  }
}

function spinLuckyDrawInState(
  state: PersistedLiveOpsState,
  params: {
    userId: string;
    idempotencyKey: string;
    walletStore: DurableCoinWalletStore;
    progressionStore: DurableProgressionStore;
    nowMs: number;
    randomRollOverride?: number;
    gateOptions?: LiveOpsGateOptions;
  }
): { result: SpinLuckyDrawResult; dirty: boolean } {
  const productionConfig =
    params.gateOptions?.productionConfig !== undefined
      ? params.gateOptions.productionConfig
      : APPROVED_PRODUCTION_LIVE_OPS_CONFIG;
  const gate = evaluateLiveOpsProductionGate(productionConfig, params.gateOptions?.env, params.nowMs);

  // DEV-096 / AT-RWD-001: Fail-closed in production when approved config is missing/invalid/expired/illustrative
  if (!gate.enabled) {
    const reason = gate.reason || 'UNAPPROVED_PRODUCTION_REWARD_CONFIG';
    observability.recordDailyRewardsIncident('config_disabled', reason);
    return {
      result: {
        ok: false,
        reason,
        snapshot: buildLiveOpsSnapshot(
          state,
          params.userId,
          params.progressionStore,
          params.nowMs,
          params.gateOptions
        ),
      },
      dirty: false,
    };
  }

  const rec = getOrCreateUser(state, params.userId);
  const istDateKey = getIstDateKey(params.nowMs);
  const existing = rec.drawByIstDate[istDateKey];

  if (existing) {
    const wallet = params.walletStore.getWallet(params.userId, params.nowMs);
    if (existing.idempotencyKey === params.idempotencyKey) {
      return {
        result: {
          ok: true,
          draw: { ...existing },
          balance: wallet.balance,
          duplicate: true,
          snapshot: buildLiveOpsSnapshot(
            state,
            params.userId,
            params.progressionStore,
            params.nowMs,
            params.gateOptions
          ),
        },
        dirty: false,
      };
    }
    observability.record('lucky_draw_duplicate_blocked', { code: 'ALREADY_CLAIMED_TODAY' });
    return {
      result: {
        ok: false,
        reason: 'LUCKY_DRAW_ALREADY_CLAIMED_TODAY',
        draw: { ...existing },
        balance: wallet.balance,
        snapshot: buildLiveOpsSnapshot(
          state,
          params.userId,
          params.progressionStore,
          params.nowMs,
          params.gateOptions
        ),
      },
      dirty: false,
    };
  }

  // Server-side secure random band selection (client NEVER chooses reward)
  const effectiveBands = productionConfig?.luckyDrawBands ?? DAILY_LUCKY_DRAW_CONFIG.bands;
  const effectiveTotalWeight =
    effectiveBands.reduce((sum, b) => sum + b.weight, 0) || LUCKY_DRAW_TOTAL_WEIGHT;
  const selectedBand = selectWeightedLuckyDrawBand(effectiveBands, params.randomRollOverride);

  if (!checkDailyCap(rec, istDateKey, selectedBand.coins)) {
    observability.record('engagement_cap_triggered', { code: 'LUCKY_DRAW_DAILY_CAP' });
    return {
      result: {
        ok: false,
        reason: 'DAILY_ENGAGEMENT_COIN_CAP_REACHED',
        snapshot: buildLiveOpsSnapshot(
          state,
          params.userId,
          params.progressionStore,
          params.nowMs,
          params.gateOptions
        ),
      },
      dirty: false,
    };
  }

  const drawId = `drw_${istDateKey}_${crypto.randomBytes(4).toString('hex')}`;
  const credit = params.walletStore.creditProgramRewardAtomically({
    userId: params.userId,
    sessionId: drawId,
    idempotencyKey: `draw_${istDateKey}_${params.idempotencyKey}`,
    type: 'lucky_draw_reward',
    amount: selectedBand.coins,
    referenceId: `${istDateKey}:${selectedBand.id}`,
    label: `Daily Lucky Draw: ${selectedBand.label}`,
    featureVersion: gate.configVersion || DAILY_LUCKY_DRAW_CONFIG.version,
    eligibilityEvidence: `ist_day:${istDateKey};weight:${selectedBand.weight}/${effectiveTotalWeight}`,
    eventId: drawId,
    nowMs: params.nowMs,
  });

  if (!credit.ok || !credit.transaction) {
    return {
      result: {
        ok: false,
        reason: 'WALLET_CREDIT_FAILED',
        snapshot: buildLiveOpsSnapshot(
          state,
          params.userId,
          params.progressionStore,
          params.nowMs,
          params.gateOptions
        ),
      },
      dirty: false,
    };
  }

  const record: LuckyDrawRecord = {
    drawId,
    istDateKey,
    bandId: selectedBand.id,
    label: selectedBand.label,
    coins: selectedBand.coins,
    probabilityPct: selectedBand.probabilityPct,
    configVersion: gate.configVersion || DAILY_LUCKY_DRAW_CONFIG.version,
    transactionId: credit.transaction.transactionId,
    idempotencyKey: params.idempotencyKey,
    createdAtMs: params.nowMs,
  };

  rec.drawByIstDate[istDateKey] = record;
  rec.drawHistory.unshift(record);
  if (rec.drawHistory.length > MAX_DRAW_HISTORY) {
    rec.drawHistory.length = MAX_DRAW_HISTORY;
  }
  recordDailyCapUsage(rec, istDateKey, selectedBand.coins);
  observability.record('lucky_draw_spin', { code: selectedBand.id });
  observability.recordLuckyDrawBand(selectedBand.id);

  return {
    result: {
      ok: true,
      draw: { ...record },
      balance: credit.balance,
      duplicate: credit.duplicate,
      snapshot: buildLiveOpsSnapshot(
        state,
        params.userId,
        params.progressionStore,
        params.nowMs,
        params.gateOptions
      ),
    },
    dirty: true,
  };
}

function recordQualifyingRunInState(
  state: PersistedLiveOpsState,
  input: RecordLiveOpsRunInput,
  progressionStore: DurableProgressionStore
): { snapshot: LiveOpsSnapshot; dirty: boolean } {
  const nowMs = input.nowMs ?? Date.now();
  const rec = getOrCreateUser(state, input.userId);

  // Zen mode excluded from ranked live-ops streaks, tournaments, and seasonal events
  if (input.mode === 'zen') {
    return {
      snapshot: buildLiveOpsSnapshot(state, input.userId, progressionStore, nowMs),
      dirty: false,
    };
  }

  if (rec.processedRunSessions.includes(input.sessionId)) {
    return {
      snapshot: buildLiveOpsSnapshot(state, input.userId, progressionStore, nowMs),
      dirty: false,
    };
  }

  const safeScore = Math.max(0, Math.floor(input.verifiedScore));
  const safeLines = Math.max(0, Math.floor(input.verifiedLines));
  const safeElapsed = Math.max(1, Math.floor(input.elapsedMs));
  const istDateKey = getIstDateKey(nowMs);
  const prevIstDate = getPreviousDateKey(istDateKey);

  // 1. FE-021 Six-Day Verified Play Streak
  const meetsStreakMinimum =
    safeScore >= SIX_DAY_STREAK_CONFIG.qualifyingMinimums.minScoreOrLines.minScore ||
    safeLines >= SIX_DAY_STREAK_CONFIG.qualifyingMinimums.minScoreOrLines.minLines;

  if (meetsStreakMinimum && rec.streak.lastQualifiedIstDate !== istDateKey) {
    if (rec.streak.lastQualifiedIstDate === prevIstDate) {
      if (rec.streak.currentStreakDay >= SIX_DAY_STREAK_CONFIG.cycleLengthDays) {
        // Completed previous 6-day cycle -> start fresh cycle at Day 1
        rec.streak.cycleNumber += 1;
        rec.streak.currentStreakDay = 1;
        rec.streak.unlockedDays = { 1: { unlockedAtMs: nowMs, sessionId: input.sessionId } };
        rec.streak.claimedDays = {};
      } else {
        rec.streak.currentStreakDay += 1;
        rec.streak.unlockedDays[rec.streak.currentStreakDay] = {
          unlockedAtMs: nowMs,
          sessionId: input.sessionId,
        };
      }
    } else {
      // First ever qualifying day or missed >= 1 calendar day -> reset to Day 1 (grace day disabled)
      if (rec.streak.lastQualifiedIstDate !== null) {
        observability.record('streak_missed_reset');
      }
      rec.streak.currentStreakDay = 1;
      rec.streak.unlockedDays = { 1: { unlockedAtMs: nowMs, sessionId: input.sessionId } };
      rec.streak.claimedDays = {};
    }
    rec.streak.lastQualifiedIstDate = istDateKey;
    observability.record('streak_day_qualified', { code: `day_${rec.streak.currentStreakDay}` });
  }

  // 2. FE-024 Weekly Asynchronous Tournament Entry (best valid result per account per week)
  const modeKey = input.mode as TournamentMode;
  const tournament = getOrCreateTournament(state, modeKey, nowMs);
  if (
    tournament.publicationState === 'active' &&
    nowMs >= tournament.startAtMs &&
    nowMs <= tournament.endAtMs
  ) {
    // Sprint tournament only ranks completed 40-line runs
    const eligibleForBoard = modeKey !== 'sprint' || (input.isSprint40Complete && safeLines >= 40);
    if (eligibleForBoard) {
      const candidate: TournamentEntryRecord = {
        userId: input.userId,
        playerName: (input.playerName || 'Arcade Player').trim().slice(0, 28) || 'Arcade Player',
        mode: modeKey,
        sessionId: input.sessionId,
        score: safeScore,
        lines: safeLines,
        elapsedMs: safeElapsed,
        completed40L: Boolean(input.isSprint40Complete && safeLines >= 40),
        revived: Boolean(input.revived),
        recordedAtMs: nowMs,
      };
      const existing = tournament.entriesByUser[input.userId];
      if (isBetterTournamentEntry(modeKey, candidate, existing)) {
        tournament.entriesByUser[input.userId] = candidate;
        observability.record('tournament_entry_recorded', { mode: modeKey });
      }
    }
  }

  // 3. FE-027 Weekend / Seasonal Events Progress (only active window + eligible mode)
  const events = getSeasonalEventsForTimestamp(nowMs);
  for (const evt of events) {
    if (evt.status !== 'active') continue;
    if (!evt.eligibleModes.includes(input.mode)) continue;
    if (!rec.eventProgress[evt.id]) {
      rec.eventProgress[evt.id] = { value: 0, sessionIds: [] };
    }
    const ep = rec.eventProgress[evt.id];
    if (ep.sessionIds.includes(input.sessionId)) continue;
    if (evt.metric === 'event_lines_cleared') {
      ep.value += safeLines;
    } else if (evt.metric === 'event_marathon_best_score' && input.mode === 'marathon') {
      ep.value = Math.max(ep.value, safeScore);
    } else if (evt.metric === 'event_sprint_completed' && input.mode === 'sprint' && input.isSprint40Complete) {
      ep.value += 1;
    }
    ep.sessionIds.push(input.sessionId);
  }

  rec.processedRunSessions.push(input.sessionId);
  if (rec.processedRunSessions.length > MAX_PROCESSED_RUNS) {
    rec.processedRunSessions.shift();
  }

  return {
    snapshot: buildLiveOpsSnapshot(state, input.userId, progressionStore, nowMs),
    dirty: true,
  };
}

function claimStreakDayInState(
  state: PersistedLiveOpsState,
  params: {
    userId: string;
    day: number;
    idempotencyKey: string;
    walletStore: DurableCoinWalletStore;
    progressionStore: DurableProgressionStore;
    nowMs: number;
    gateOptions?: LiveOpsGateOptions;
  }
): { result: ClaimLiveOpsRewardResult; dirty: boolean } {
  const productionConfig =
    params.gateOptions?.productionConfig !== undefined
      ? params.gateOptions.productionConfig
      : APPROVED_PRODUCTION_LIVE_OPS_CONFIG;
  const gate = evaluateLiveOpsProductionGate(productionConfig, params.gateOptions?.env, params.nowMs);
  if (!gate.enabled) {
    const reason = gate.reason || 'UNAPPROVED_PRODUCTION_REWARD_CONFIG';
    observability.recordDailyRewardsIncident('config_disabled', reason);
    return {
      result: {
        ok: false,
        reason,
        snapshot: buildLiveOpsSnapshot(
          state,
          params.userId,
          params.progressionStore,
          params.nowMs,
          params.gateOptions
        ),
      },
      dirty: false,
    };
  }

  const dayDef = SIX_DAY_STREAK_CONFIG.days.find((d) => d.day === params.day);
  if (!dayDef) {
    return {
      result: {
        ok: false,
        reason: 'INVALID_STREAK_DAY',
        snapshot: buildLiveOpsSnapshot(
          state,
          params.userId,
          params.progressionStore,
          params.nowMs,
          params.gateOptions
        ),
      },
      dirty: false,
    };
  }

  const rec = getOrCreateUser(state, params.userId);
  const istDateKey = getIstDateKey(params.nowMs);
  const prevIstDate = getPreviousDateKey(istDateKey);
  const streakActive =
    rec.streak.lastQualifiedIstDate === istDateKey ||
    rec.streak.lastQualifiedIstDate === prevIstDate;

  if (!streakActive || !rec.streak.unlockedDays[dayDef.day]) {
    return {
      result: {
        ok: false,
        reason: 'STREAK_DAY_NOT_UNLOCKED',
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  const existingClaim = rec.streak.claimedDays[dayDef.day];
  if (existingClaim) {
    const wallet = params.walletStore.getWallet(params.userId, params.nowMs);
    if (existingClaim.idempotencyKey === params.idempotencyKey) {
      return {
        result: {
          ok: true,
          creditedCoins: 0,
          creditedXp: 0,
          balance: wallet.balance,
          duplicate: true,
          snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
        },
        dirty: false,
      };
    }
    return {
      result: {
        ok: false,
        reason: 'STREAK_DAY_ALREADY_CLAIMED',
        balance: wallet.balance,
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  if (!checkDailyCap(rec, istDateKey, dayDef.coins)) {
    observability.record('engagement_cap_triggered', { code: 'STREAK_DAILY_CAP' });
    return {
      result: {
        ok: false,
        reason: 'DAILY_ENGAGEMENT_COIN_CAP_REACHED',
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  const cycleKey = `c${rec.streak.cycleNumber}_d${dayDef.day}`;
  const credit = params.walletStore.creditProgramRewardAtomically({
    userId: params.userId,
    sessionId: rec.streak.unlockedDays[dayDef.day].sessionId,
    idempotencyKey: `streak_${cycleKey}_${params.idempotencyKey}`,
    type: 'streak_reward',
    amount: dayDef.coins,
    referenceId: cycleKey,
    label: `6-Day Play Streak: ${dayDef.label}`,
    featureVersion: SIX_DAY_STREAK_CONFIG.version,
    eligibilityEvidence: `cycle:${rec.streak.cycleNumber};day:${dayDef.day};session:${rec.streak.unlockedDays[dayDef.day].sessionId}`,
    eventId: `streak_${cycleKey}`,
    nowMs: params.nowMs,
  });

  if (!credit.ok || !credit.transaction) {
    return {
      result: {
        ok: false,
        reason: 'WALLET_CREDIT_FAILED',
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  rec.streak.claimedDays[dayDef.day] = {
    claimedAtMs: params.nowMs,
    transactionId: credit.transaction.transactionId,
    idempotencyKey: params.idempotencyKey,
  };
  rec.bonusXp += dayDef.xp;
  recordDailyCapUsage(rec, istDateKey, dayDef.coins);
  observability.record('streak_day_claimed', { code: `day_${dayDef.day}` });

  let cycleRolledOver = false;
  if (dayDef.day === SIX_DAY_STREAK_CONFIG.cycleLengthDays) {
    // FE-021: Day 6 reward and next-cycle transition are atomic.
    // Keep lastQualifiedIstDate = istDateKey so a second game today does not start Cycle 2 on the same IST day.
    rec.streak.cycleNumber += 1;
    rec.streak.currentStreakDay = 0;
    rec.streak.unlockedDays = {};
    rec.streak.claimedDays = {};
    cycleRolledOver = true;
    observability.record('streak_cycle_completed', { code: `cycle_${rec.streak.cycleNumber - 1}` });
  }

  return {
    result: {
      ok: true,
      creditedCoins: credit.creditedCoins,
      creditedXp: dayDef.xp,
      cycleRolledOver,
      balance: credit.balance,
      duplicate: credit.duplicate,
      snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
    },
    dirty: true,
  };
}

function claimTreasureTrailInState(
  state: PersistedLiveOpsState,
  params: {
    userId: string;
    stepId: string;
    idempotencyKey: string;
    walletStore: DurableCoinWalletStore;
    progressionStore: DurableProgressionStore;
    nowMs: number;
    gateOptions?: LiveOpsGateOptions;
  }
): { result: ClaimLiveOpsRewardResult; dirty: boolean } {
  const productionConfig =
    params.gateOptions?.productionConfig !== undefined
      ? params.gateOptions.productionConfig
      : APPROVED_PRODUCTION_LIVE_OPS_CONFIG;
  const gate = evaluateLiveOpsProductionGate(productionConfig, params.gateOptions?.env, params.nowMs);
  if (!gate.enabled) {
    const reason = gate.reason || 'UNAPPROVED_PRODUCTION_REWARD_CONFIG';
    observability.recordDailyRewardsIncident('config_disabled', reason);
    return {
      result: {
        ok: false,
        reason,
        snapshot: buildLiveOpsSnapshot(
          state,
          params.userId,
          params.progressionStore,
          params.nowMs,
          params.gateOptions
        ),
      },
      dirty: false,
    };
  }

  const nodeIndex = TREASURE_TRAIL_CONFIG.nodes.findIndex((n) => n.id === params.stepId);
  if (nodeIndex === -1) {
    return {
      result: {
        ok: false,
        reason: 'TRAIL_STEP_NOT_FOUND',
        snapshot: buildLiveOpsSnapshot(
          state,
          params.userId,
          params.progressionStore,
          params.nowMs,
          params.gateOptions
        ),
      },
      dirty: false,
    };
  }

  const node = TREASURE_TRAIL_CONFIG.nodes[nodeIndex];
  const rec = getOrCreateUser(state, params.userId);
  const existing = rec.claimedTrailSteps[node.id];

  if (existing) {
    const wallet = params.walletStore.getWallet(params.userId, params.nowMs);
    if (existing.idempotencyKey === params.idempotencyKey) {
      return {
        result: {
          ok: true,
          creditedCoins: 0,
          creditedXp: 0,
          balance: wallet.balance,
          duplicate: true,
          snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
        },
        dirty: false,
      };
    }
    return {
      result: {
        ok: false,
        reason: 'TRAIL_STEP_ALREADY_CLAIMED',
        balance: wallet.balance,
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  // Enforce strictly linear path: cannot skip prior steps
  if (nodeIndex > 0) {
    const prevNode = TREASURE_TRAIL_CONFIG.nodes[nodeIndex - 1];
    if (!rec.claimedTrailSteps[prevNode.id]) {
      return {
        result: {
          ok: false,
          reason: 'PREVIOUS_TRAIL_STEP_REQUIRED',
          snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
        },
        dirty: false,
      };
    }
  }

  const prog = params.progressionStore.getProgression(params.userId, params.nowMs);
  const currentValue = getTrailMetricValue(node.metric, prog);
  if (currentValue < node.target) {
    return {
      result: {
        ok: false,
        reason: 'TRAIL_STEP_NOT_UNLOCKED',
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  let totalCoins = node.rewardCoins;
  let grantedCosmeticId: string | undefined;
  if (node.rewardCosmeticId) {
    const grant = params.progressionStore.grantCosmeticReward({
      userId: params.userId,
      itemId: node.rewardCosmeticId,
      sourceKey: `trail_${node.id}`,
      nowMs: params.nowMs,
    });
    if (grant.granted) {
      grantedCosmeticId = node.rewardCosmeticId;
    } else if (grant.alreadyOwned) {
      totalCoins += 35; // Fallback coin value if player already bought the cosmetic in the shop
    }
  }

  const istDateKey = getIstDateKey(params.nowMs);
  if (!checkDailyCap(rec, istDateKey, totalCoins)) {
    observability.record('engagement_cap_triggered', { code: 'TRAIL_DAILY_CAP' });
    return {
      result: {
        ok: false,
        reason: 'DAILY_ENGAGEMENT_COIN_CAP_REACHED',
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  const credit = params.walletStore.creditProgramRewardAtomically({
    userId: params.userId,
    sessionId: `trail_${node.id}`,
    idempotencyKey: `trail_${node.id}_${params.idempotencyKey}`,
    type: 'treasure_trail_reward',
    amount: totalCoins,
    referenceId: node.id,
    label: `Treasure Trail Step ${node.step}: ${node.title}`,
    featureVersion: TREASURE_TRAIL_CONFIG.version,
    eligibilityEvidence: `metric:${node.metric};value:${currentValue}>=${node.target}`,
    eventId: `trail_${node.id}`,
    nowMs: params.nowMs,
  });

  if (!credit.ok || !credit.transaction) {
    return {
      result: {
        ok: false,
        reason: 'WALLET_CREDIT_FAILED',
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  rec.claimedTrailSteps[node.id] = {
    claimedAtMs: params.nowMs,
    transactionId: credit.transaction.transactionId,
    idempotencyKey: params.idempotencyKey,
  };
  rec.bonusXp += node.rewardXp;
  if (node.rewardBadgeId && !rec.earnedBadges.some((b) => b.id === node.rewardBadgeId)) {
    rec.earnedBadges.push({
      id: node.rewardBadgeId,
      label: node.rewardBadgeLabel || node.title,
      earnedAtMs: params.nowMs,
    });
  }
  recordDailyCapUsage(rec, istDateKey, totalCoins);
  observability.record('treasure_trail_claimed', { code: node.id });

  return {
    result: {
      ok: true,
      creditedCoins: credit.creditedCoins,
      creditedXp: node.rewardXp,
      grantedCosmeticId,
      grantedBadgeId: node.rewardBadgeId,
      balance: credit.balance,
      duplicate: credit.duplicate,
      snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
    },
    dirty: true,
  };
}

function finalizeTournamentInState(
  state: PersistedLiveOpsState,
  params: { tournamentId: string; nowMs: number }
): { ok: boolean; reason?: string; participantCount: number; alreadyFinalized?: boolean; dirty: boolean } {
  const t = state.tournaments[params.tournamentId];
  if (!t) {
    return { ok: false, reason: 'TOURNAMENT_NOT_FOUND', participantCount: 0, dirty: false };
  }
  if (t.publicationState === 'finalized') {
    return {
      ok: true,
      participantCount: Object.keys(t.entriesByUser).length,
      alreadyFinalized: true,
      dirty: false,
    };
  }
  if (params.nowMs < t.freezeAtMs) {
    return {
      ok: false,
      reason: 'TOURNAMENT_STILL_ACTIVE',
      participantCount: Object.keys(t.entriesByUser).length,
      dirty: false,
    };
  }

  const sorted = sortTournamentEntriesDeterministic(t.mode, Object.values(t.entriesByUser));
  const finalizedRanks: Record<string, number> = {};
  sorted.forEach((entry, idx) => {
    finalizedRanks[entry.userId] = idx + 1;
  });

  t.finalizedRanks = finalizedRanks;
  t.publicationState = 'finalized';
  t.finalizedAtMs = params.nowMs;

  return { ok: true, participantCount: sorted.length, dirty: true };
}

function claimTournamentRewardInState(
  state: PersistedLiveOpsState,
  params: {
    userId: string;
    tournamentId: string;
    idempotencyKey: string;
    walletStore: DurableCoinWalletStore;
    progressionStore: DurableProgressionStore;
    nowMs: number;
    gateOptions?: LiveOpsGateOptions;
  }
): { result: ClaimLiveOpsRewardResult; dirty: boolean } {
  const productionConfig =
    params.gateOptions?.productionConfig !== undefined
      ? params.gateOptions.productionConfig
      : APPROVED_PRODUCTION_LIVE_OPS_CONFIG;
  const gate = evaluateLiveOpsProductionGate(productionConfig, params.gateOptions?.env, params.nowMs);
  if (!gate.enabled) {
    const reason = gate.reason || 'UNAPPROVED_PRODUCTION_REWARD_CONFIG';
    observability.recordDailyRewardsIncident('config_disabled', reason);
    return {
      result: {
        ok: false,
        reason,
        snapshot: buildLiveOpsSnapshot(
          state,
          params.userId,
          params.progressionStore,
          params.nowMs,
          params.gateOptions
        ),
      },
      dirty: false,
    };
  }

  const t = state.tournaments[params.tournamentId];
  if (!t) {
    return {
      result: {
        ok: false,
        reason: 'TOURNAMENT_NOT_FOUND',
        snapshot: buildLiveOpsSnapshot(
          state,
          params.userId,
          params.progressionStore,
          params.nowMs,
          params.gateOptions
        ),
      },
      dirty: false,
    };
  }

  // Auto-finalize if past freezeAtMs so players can seamlessly claim once week closes
  if (t.publicationState !== 'finalized' && params.nowMs >= t.freezeAtMs) {
    finalizeTournamentInState(state, { tournamentId: t.tournamentId, nowMs: params.nowMs });
  }

  if (t.publicationState !== 'finalized') {
    return {
      result: {
        ok: false,
        reason: 'TOURNAMENT_NOT_FINALIZED',
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  const rank = t.finalizedRanks?.[params.userId];
  if (!rank) {
    return {
      result: {
        ok: false,
        reason: 'NOT_RANKED_IN_TOURNAMENT',
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  const rec = getOrCreateUser(state, params.userId);
  const existing = rec.claimedTournaments[t.tournamentId];
  if (existing) {
    const wallet = params.walletStore.getWallet(params.userId, params.nowMs);
    if (existing.idempotencyKey === params.idempotencyKey) {
      return {
        result: {
          ok: true,
          creditedCoins: 0,
          creditedXp: 0,
          balance: wallet.balance,
          duplicate: true,
          snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
        },
        dirty: false,
      };
    }
    return {
      result: {
        ok: false,
        reason: 'TOURNAMENT_REWARD_ALREADY_CLAIMED',
        balance: wallet.balance,
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  const tier = getTournamentRewardForRank(rank);
  const credit = params.walletStore.creditProgramRewardAtomically({
    userId: params.userId,
    sessionId: t.entriesByUser[params.userId]?.sessionId || t.tournamentId,
    idempotencyKey: `tourn_${t.tournamentId}_${params.idempotencyKey}`,
    type: 'tournament_reward',
    amount: tier.coins,
    referenceId: `${t.tournamentId}:rank_${rank}`,
    label: `Weekly ${t.mode.toUpperCase()} Tournament (${tier.label} · #${rank})`,
    featureVersion: WEEKLY_TOURNAMENT_CONFIG.version,
    eligibilityEvidence: `tournament:${t.tournamentId};rank:${rank};tier:${tier.label}`,
    eventId: t.tournamentId,
    nowMs: params.nowMs,
  });

  if (!credit.ok || !credit.transaction) {
    return {
      result: {
        ok: false,
        reason: 'WALLET_CREDIT_FAILED',
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  rec.claimedTournaments[t.tournamentId] = {
    claimedAtMs: params.nowMs,
    transactionId: credit.transaction.transactionId,
    idempotencyKey: params.idempotencyKey,
    rank,
  };
  rec.bonusXp += tier.xp;
  observability.record('tournament_payout_claimed', { mode: t.mode, code: `rank_${rank}` });

  return {
    result: {
      ok: true,
      creditedCoins: credit.creditedCoins,
      creditedXp: tier.xp,
      rank,
      balance: credit.balance,
      duplicate: credit.duplicate,
      snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
    },
    dirty: true,
  };
}

function claimSeasonalEventInState(
  state: PersistedLiveOpsState,
  params: {
    userId: string;
    eventId: string;
    idempotencyKey: string;
    walletStore: DurableCoinWalletStore;
    progressionStore: DurableProgressionStore;
    nowMs: number;
    gateOptions?: LiveOpsGateOptions;
  }
): { result: ClaimLiveOpsRewardResult; dirty: boolean } {
  const productionConfig =
    params.gateOptions?.productionConfig !== undefined
      ? params.gateOptions.productionConfig
      : APPROVED_PRODUCTION_LIVE_OPS_CONFIG;
  const gate = evaluateLiveOpsProductionGate(productionConfig, params.gateOptions?.env, params.nowMs);
  if (!gate.enabled) {
    const reason = gate.reason || 'UNAPPROVED_PRODUCTION_REWARD_CONFIG';
    observability.recordDailyRewardsIncident('config_disabled', reason);
    return {
      result: {
        ok: false,
        reason,
        snapshot: buildLiveOpsSnapshot(
          state,
          params.userId,
          params.progressionStore,
          params.nowMs,
          params.gateOptions
        ),
      },
      dirty: false,
    };
  }

  const events = getSeasonalEventsForTimestamp(params.nowMs);
  const evt = events.find((e) => e.id === params.eventId);
  if (!evt) {
    return {
      result: {
        ok: false,
        reason: 'EVENT_NOT_FOUND_OR_EXPIRED',
        snapshot: buildLiveOpsSnapshot(
          state,
          params.userId,
          params.progressionStore,
          params.nowMs,
          params.gateOptions
        ),
      },
      dirty: false,
    };
  }

  if (evt.status !== 'active') {
    return {
      result: {
        ok: false,
        reason: evt.status === 'scheduled' ? 'EVENT_NOT_STARTED' : 'EVENT_EXPIRED',
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  const rec = getOrCreateUser(state, params.userId);
  const existing = rec.claimedEvents[evt.id];
  if (existing) {
    const wallet = params.walletStore.getWallet(params.userId, params.nowMs);
    if (existing.idempotencyKey === params.idempotencyKey) {
      return {
        result: {
          ok: true,
          creditedCoins: 0,
          creditedXp: 0,
          balance: wallet.balance,
          duplicate: true,
          snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
        },
        dirty: false,
      };
    }
    return {
      result: {
        ok: false,
        reason: 'EVENT_ALREADY_CLAIMED',
        balance: wallet.balance,
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  const progress = rec.eventProgress[evt.id]?.value || 0;
  if (progress < evt.target) {
    return {
      result: {
        ok: false,
        reason: 'EVENT_OBJECTIVE_NOT_MET',
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  const istDateKey = getIstDateKey(params.nowMs);
  if (!checkDailyCap(rec, istDateKey, evt.rewardCoins)) {
    observability.record('engagement_cap_triggered', { code: 'EVENT_DAILY_CAP' });
    return {
      result: {
        ok: false,
        reason: 'DAILY_ENGAGEMENT_COIN_CAP_REACHED',
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  const credit = params.walletStore.creditProgramRewardAtomically({
    userId: params.userId,
    sessionId: evt.id,
    idempotencyKey: `evt_${evt.id}_${params.idempotencyKey}`,
    type: 'event_reward',
    amount: evt.rewardCoins,
    referenceId: evt.id,
    label: `Event: ${evt.title}`,
    featureVersion: LIVE_OPS_CONFIG_VERSION,
    eligibilityEvidence: `event:${evt.id};progress:${progress}>=${evt.target}`,
    eventId: evt.id,
    nowMs: params.nowMs,
  });

  if (!credit.ok || !credit.transaction) {
    return {
      result: {
        ok: false,
        reason: 'WALLET_CREDIT_FAILED',
        snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
      },
      dirty: false,
    };
  }

  rec.claimedEvents[evt.id] = {
    claimedAtMs: params.nowMs,
    transactionId: credit.transaction.transactionId,
    idempotencyKey: params.idempotencyKey,
  };
  rec.bonusXp += evt.rewardXp;
  recordDailyCapUsage(rec, istDateKey, evt.rewardCoins);
  observability.record('seasonal_event_claimed', { code: evt.id });

  return {
    result: {
      ok: true,
      creditedCoins: credit.creditedCoins,
      creditedXp: evt.rewardXp,
      balance: credit.balance,
      duplicate: credit.duplicate,
      snapshot: buildLiveOpsSnapshot(state, params.userId, params.progressionStore, params.nowMs),
    },
    dirty: true,
  };
}

// ============================================================================
// Store Interface & Implementations (Memory + Durable FileBacked)
// ============================================================================

export interface DurableLiveOpsStore {
  getSnapshot(userId: string, nowMs?: number): LiveOpsSnapshot;
  recordQualifyingVerifiedRun(input: RecordLiveOpsRunInput): LiveOpsSnapshot;
  spinDailyLuckyDraw(params: {
    userId: string;
    idempotencyKey: string;
    nowMs?: number;
    randomRollOverride?: number;
  }): SpinLuckyDrawResult;
  claimStreakDay(params: {
    userId: string;
    day: number;
    idempotencyKey: string;
    nowMs?: number;
  }): ClaimLiveOpsRewardResult;
  claimTreasureTrailStep(params: {
    userId: string;
    stepId: string;
    idempotencyKey: string;
    nowMs?: number;
  }): ClaimLiveOpsRewardResult;
  finalizeWeeklyTournament(params: {
    tournamentId: string;
    nowMs?: number;
  }): { ok: boolean; reason?: string; participantCount: number; alreadyFinalized?: boolean };
  claimTournamentReward(params: {
    userId: string;
    tournamentId: string;
    idempotencyKey: string;
    nowMs?: number;
  }): ClaimLiveOpsRewardResult;
  claimSeasonalEventReward(params: {
    userId: string;
    eventId: string;
    idempotencyKey: string;
    nowMs?: number;
  }): ClaimLiveOpsRewardResult;
  updateProfilePrivacy(params: {
    userId: string;
    privacy: Partial<ProfilePrivacySettings>;
    nowMs?: number;
  }): LiveOpsSnapshot;
}

export class MemoryLiveOpsStore implements DurableLiveOpsStore {
  private state: PersistedLiveOpsState = { version: 1, users: {}, tournaments: {} };
  private readonly walletStore: DurableCoinWalletStore;
  private readonly progressionStore: DurableProgressionStore;
  private readonly gateOptions?: LiveOpsGateOptions;

  constructor(
    walletStore: DurableCoinWalletStore = defaultWalletStore,
    progressionStore: DurableProgressionStore = defaultProgressionStore,
    gateOptions?: LiveOpsGateOptions
  ) {
    this.walletStore = walletStore;
    this.progressionStore = progressionStore;
    this.gateOptions = gateOptions;
  }

  getSnapshot(userId: string, nowMs = Date.now()): LiveOpsSnapshot {
    return buildLiveOpsSnapshot(this.state, userId, this.progressionStore, nowMs, this.gateOptions);
  }

  recordQualifyingVerifiedRun(input: RecordLiveOpsRunInput): LiveOpsSnapshot {
    return recordQualifyingRunInState(this.state, input, this.progressionStore).snapshot;
  }

  spinDailyLuckyDraw(params: {
    userId: string;
    idempotencyKey: string;
    nowMs?: number;
    randomRollOverride?: number;
  }): SpinLuckyDrawResult {
    return spinLuckyDrawInState(this.state, {
      ...params,
      walletStore: this.walletStore,
      progressionStore: this.progressionStore,
      nowMs: params.nowMs ?? Date.now(),
      gateOptions: this.gateOptions,
    }).result;
  }

  claimStreakDay(params: {
    userId: string;
    day: number;
    idempotencyKey: string;
    nowMs?: number;
  }): ClaimLiveOpsRewardResult {
    return claimStreakDayInState(this.state, {
      ...params,
      walletStore: this.walletStore,
      progressionStore: this.progressionStore,
      nowMs: params.nowMs ?? Date.now(),
      gateOptions: this.gateOptions,
    }).result;
  }

  claimTreasureTrailStep(params: {
    userId: string;
    stepId: string;
    idempotencyKey: string;
    nowMs?: number;
  }): ClaimLiveOpsRewardResult {
    return claimTreasureTrailInState(this.state, {
      ...params,
      walletStore: this.walletStore,
      progressionStore: this.progressionStore,
      nowMs: params.nowMs ?? Date.now(),
      gateOptions: this.gateOptions,
    }).result;
  }

  finalizeWeeklyTournament(params: { tournamentId: string; nowMs?: number }) {
    const { ok, reason, participantCount, alreadyFinalized } = finalizeTournamentInState(this.state, {
      tournamentId: params.tournamentId,
      nowMs: params.nowMs ?? Date.now(),
    });
    return { ok, reason, participantCount, alreadyFinalized };
  }

  claimTournamentReward(params: {
    userId: string;
    tournamentId: string;
    idempotencyKey: string;
    nowMs?: number;
  }): ClaimLiveOpsRewardResult {
    return claimTournamentRewardInState(this.state, {
      ...params,
      walletStore: this.walletStore,
      progressionStore: this.progressionStore,
      nowMs: params.nowMs ?? Date.now(),
      gateOptions: this.gateOptions,
    }).result;
  }

  claimSeasonalEventReward(params: {
    userId: string;
    eventId: string;
    idempotencyKey: string;
    nowMs?: number;
  }): ClaimLiveOpsRewardResult {
    return claimSeasonalEventInState(this.state, {
      ...params,
      walletStore: this.walletStore,
      progressionStore: this.progressionStore,
      nowMs: params.nowMs ?? Date.now(),
      gateOptions: this.gateOptions,
    }).result;
  }

  updateProfilePrivacy(params: {
    userId: string;
    privacy: Partial<ProfilePrivacySettings>;
    nowMs?: number;
  }): LiveOpsSnapshot {
    const rec = getOrCreateUser(this.state, params.userId);
    rec.profilePrivacy = {
      showVerifiedStatsPublic:
        typeof params.privacy.showVerifiedStatsPublic === 'boolean'
          ? params.privacy.showVerifiedStatsPublic
          : rec.profilePrivacy.showVerifiedStatsPublic,
      showCollectionPublic:
        typeof params.privacy.showCollectionPublic === 'boolean'
          ? params.privacy.showCollectionPublic
          : rec.profilePrivacy.showCollectionPublic,
      showPersonalBestsPublic:
        typeof params.privacy.showPersonalBestsPublic === 'boolean'
          ? params.privacy.showPersonalBestsPublic
          : rec.profilePrivacy.showPersonalBestsPublic,
    };
    return buildLiveOpsSnapshot(
      this.state,
      params.userId,
      this.progressionStore,
      params.nowMs ?? Date.now(),
      this.gateOptions
    );
  }
}

export class FileBackedLiveOpsStore implements DurableLiveOpsStore {
  private readonly filePath: string;
  private readonly lockPath: string;
  private readonly walletStore: DurableCoinWalletStore;
  private readonly progressionStore: DurableProgressionStore;
  private readonly gateOptions?: LiveOpsGateOptions;

  constructor(
    optionsOrPath?:
      | string
      | {
          filePath?: string;
          walletStore?: DurableCoinWalletStore;
          progressionStore?: DurableProgressionStore;
          productionConfig?: LiveOpsProductionConfigBundle | null;
          env?: Record<string, string | undefined>;
        },
    walletStoreArg?: DurableCoinWalletStore,
    progressionStoreArg?: DurableProgressionStore
  ) {
    const resolvedPath =
      typeof optionsOrPath === 'string' ? optionsOrPath : optionsOrPath?.filePath;
    this.filePath = resolveDurableStorePath({
      envVar: 'LIVE_OPS_STORE_PATH',
      defaultFileName: 'blocato-arcade-liveops-store.json',
      explicitPath: resolvedPath,
    });
    this.lockPath = `${this.filePath}.lock`;
    this.walletStore =
      walletStoreArg ||
      (typeof optionsOrPath === 'object' ? optionsOrPath?.walletStore : undefined) ||
      defaultWalletStore;
    this.progressionStore =
      progressionStoreArg ||
      (typeof optionsOrPath === 'object' ? optionsOrPath?.progressionStore : undefined) ||
      defaultProgressionStore;
    if (typeof optionsOrPath === 'object' && optionsOrPath) {
      this.gateOptions = {
        productionConfig: optionsOrPath.productionConfig,
        env: optionsOrPath.env,
      };
    }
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
          throw new Error('Timed out acquiring live-ops store lock.');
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

  private readStateUnsafe(): PersistedLiveOpsState {
    if (!fs.existsSync(this.filePath)) {
      return { version: 1, users: {}, tournaments: {} };
    }
    const raw = fs.readFileSync(this.filePath, 'utf8');
    if (!raw.trim()) return { version: 1, users: {}, tournaments: {} };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new StoreCorruptionError(
        'LiveOpsStore',
        this.filePath,
        err instanceof Error ? err.message : 'Malformed JSON'
      );
    }
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof (parsed as PersistedLiveOpsState).users !== 'object' ||
      (parsed as PersistedLiveOpsState).users === null
    ) {
      throw new StoreCorruptionError(
        'LiveOpsStore',
        this.filePath,
        'Persisted Live Ops state missing required users map'
      );
    }
    const typed = parsed as PersistedLiveOpsState;
    return {
      version: 1,
      users: typed.users,
      tournaments:
        typed.tournaments && typeof typed.tournaments === 'object' ? typed.tournaments : {},
    };
  }

  private writeStateAtomicUnsafe(state: PersistedLiveOpsState): void {
    this.ensureDirectory();
    const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  private withTransaction<T>(fn: (state: PersistedLiveOpsState) => { result: T; dirty: boolean }): T {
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

  getSnapshot(userId: string, nowMs = Date.now()): LiveOpsSnapshot {
    return this.withTransaction((state) => ({
      result: buildLiveOpsSnapshot(state, userId, this.progressionStore, nowMs, this.gateOptions),
      dirty: false,
    }));
  }

  recordQualifyingVerifiedRun(input: RecordLiveOpsRunInput): LiveOpsSnapshot {
    return this.withTransaction((state) => {
      const { snapshot, dirty } = recordQualifyingRunInState(state, input, this.progressionStore);
      return { result: snapshot, dirty };
    });
  }

  spinDailyLuckyDraw(params: {
    userId: string;
    idempotencyKey: string;
    nowMs?: number;
    randomRollOverride?: number;
  }): SpinLuckyDrawResult {
    return this.withTransaction((state) =>
      spinLuckyDrawInState(state, {
        ...params,
        walletStore: this.walletStore,
        progressionStore: this.progressionStore,
        nowMs: params.nowMs ?? Date.now(),
        gateOptions: this.gateOptions,
      })
    );
  }

  claimStreakDay(params: {
    userId: string;
    day: number;
    idempotencyKey: string;
    nowMs?: number;
  }): ClaimLiveOpsRewardResult {
    return this.withTransaction((state) =>
      claimStreakDayInState(state, {
        ...params,
        walletStore: this.walletStore,
        progressionStore: this.progressionStore,
        nowMs: params.nowMs ?? Date.now(),
        gateOptions: this.gateOptions,
      })
    );
  }

  claimTreasureTrailStep(params: {
    userId: string;
    stepId: string;
    idempotencyKey: string;
    nowMs?: number;
  }): ClaimLiveOpsRewardResult {
    return this.withTransaction((state) =>
      claimTreasureTrailInState(state, {
        ...params,
        walletStore: this.walletStore,
        progressionStore: this.progressionStore,
        nowMs: params.nowMs ?? Date.now(),
        gateOptions: this.gateOptions,
      })
    );
  }

  finalizeWeeklyTournament(params: { tournamentId: string; nowMs?: number }) {
    return this.withTransaction((state) => {
      const out = finalizeTournamentInState(state, {
        tournamentId: params.tournamentId,
        nowMs: params.nowMs ?? Date.now(),
      });
      return {
        result: {
          ok: out.ok,
          reason: out.reason,
          participantCount: out.participantCount,
          alreadyFinalized: out.alreadyFinalized,
        },
        dirty: out.dirty,
      };
    });
  }

  claimTournamentReward(params: {
    userId: string;
    tournamentId: string;
    idempotencyKey: string;
    nowMs?: number;
  }): ClaimLiveOpsRewardResult {
    return this.withTransaction((state) =>
      claimTournamentRewardInState(state, {
        ...params,
        walletStore: this.walletStore,
        progressionStore: this.progressionStore,
        nowMs: params.nowMs ?? Date.now(),
        gateOptions: this.gateOptions,
      })
    );
  }

  claimSeasonalEventReward(params: {
    userId: string;
    eventId: string;
    idempotencyKey: string;
    nowMs?: number;
  }): ClaimLiveOpsRewardResult {
    return this.withTransaction((state) =>
      claimSeasonalEventInState(state, {
        ...params,
        walletStore: this.walletStore,
        progressionStore: this.progressionStore,
        nowMs: params.nowMs ?? Date.now(),
        gateOptions: this.gateOptions,
      })
    );
  }

  updateProfilePrivacy(params: {
    userId: string;
    privacy: Partial<ProfilePrivacySettings>;
    nowMs?: number;
  }): LiveOpsSnapshot {
    const nowMs = params.nowMs ?? Date.now();
    return this.withTransaction((state) => {
      const rec = getOrCreateUser(state, params.userId);
      rec.profilePrivacy = {
        showVerifiedStatsPublic:
          typeof params.privacy.showVerifiedStatsPublic === 'boolean'
            ? params.privacy.showVerifiedStatsPublic
            : rec.profilePrivacy.showVerifiedStatsPublic,
        showCollectionPublic:
          typeof params.privacy.showCollectionPublic === 'boolean'
            ? params.privacy.showCollectionPublic
            : rec.profilePrivacy.showCollectionPublic,
        showPersonalBestsPublic:
          typeof params.privacy.showPersonalBestsPublic === 'boolean'
            ? params.privacy.showPersonalBestsPublic
            : rec.profilePrivacy.showPersonalBestsPublic,
      };
      return {
        result: buildLiveOpsSnapshot(state, params.userId, this.progressionStore, nowMs, this.gateOptions),
        dirty: true,
      };
    });
  }
}

export const liveOpsStore = new FileBackedLiveOpsStore();
