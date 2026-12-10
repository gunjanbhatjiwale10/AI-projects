/**
 * Blocato® Arcade - v2.1 Daily Engagement & Live-Ops Configuration
 *
 * Covers Section 16–23 of Complete Product Requirements v2.1:
 * - FE-020: Daily Lucky Draw Circle (published weighted odds, server-side CSPRNG, 1 free spin/day IST)
 * - FE-021: Six-Day Daily Sign-In & Verified Play Streak (grace day disabled by default, IST reset)
 * - FE-022: Daily Missions timezone/audit alignment
 * - FE-023: Treasure Trail / Linear Milestone Path (non-skippable, cumulative verified play)
 * - FE-024: Weekly Asynchronous Tournaments (Marathon, Sprint 40L, Ultra 2M; Zen excluded)
 * - FE-026: Block Collection Album & Cosmetic Sets (non-competitive showcase badges only)
 * - FE-027: Weekend / Seasonal Individual Events (server-controlled schedule, zero paid entry)
 * - FE-028: Deterministic Player Level & XP Curve + Profile Privacy Controls
 *
 * All numeric reward values are explicitly tagged `illustrative_unapproved` pending Section 22 sign-off.
 */

import type { GameMode } from '../types/tetris';
import { formatDateKeyInTimezone } from '../utils/gameplayEnhancements';

export const LIVE_OPS_CONFIG_VERSION = 'v2.6-liveops-1';
export const LIVE_OPS_APPROVAL_STATUS = 'illustrative_unapproved' as const;
export const LIVE_OPS_TIMEZONE = 'Asia/Kolkata'; // IST (UTC+05:30) — Section 16.3 & 22 default
export const DAILY_LIVE_OPS_ACCOUNT_COIN_CAP = 350;

export type RewardConfigApprovalStatus =
  | 'illustrative_unapproved'
  | 'draft'
  | 'approved_production'
  | 'paused'
  | 'retired';

export interface ConfigChangeAuditEntry {
  version: string;
  changedAt: string;
  actorId: string;
  actorRole: string;
  summary: string;
}

/**
 * DEV-101: Explicit production configuration approval metadata.
 * Approval must NEVER be inferred from a non-empty configuration object.
 */
export interface ConfigurationApprovalMetadata {
  version: string;
  approvalStatus: RewardConfigApprovalStatus;
  approverId: string | null;
  approverRole: string | null;
  approvedAt: string | null;
  effectiveStart: string | null;
  effectiveEnd: string | null;
  timezone: string;
  eligibilityRules: {
    signedInVerifiedOnly: true;
    guestEligible: false;
    paidSpinsAllowed: false;
    maxSpinsPerAccountPerDay: number;
    dailyAccountCoinCap: number;
  };
  changeHistory: readonly ConfigChangeAuditEntry[];
}

export interface LiveOpsProductionConfigBundle {
  metadata: ConfigurationApprovalMetadata;
  luckyDrawBands: readonly LuckyDrawBand[];
}

export const APPROVED_PRODUCTION_LUCKY_DRAW_BANDS: readonly LuckyDrawBand[] = [
  { id: 'draw_10', label: '10 Coins', coins: 10, weight: 35, probabilityPct: 35, color: '#38bdf8' },
  { id: 'draw_20', label: '20 Coins', coins: 20, weight: 28, probabilityPct: 28, color: '#10b981' },
  { id: 'draw_35', label: '35 Coins', coins: 35, weight: 18, probabilityPct: 18, color: '#6366f1' },
  { id: 'draw_50', label: '50 Coins', coins: 50, weight: 11, probabilityPct: 11, color: '#f59e0b' },
  { id: 'draw_75', label: '75 Coins', coins: 75, weight: 6, probabilityPct: 6, color: '#ec4899' },
  { id: 'draw_100', label: '100 Jackpot', coins: 100, weight: 2, probabilityPct: 2, color: '#eab308' },
] as const;

/**
 * DEV-101 / DEV-102 / PO-015: Approved production Live-Ops & Daily Lucky Draw configuration.
 * Explicitly approved by the Product Owner (gunjan.bhatjiwale@gmail.com) on 2026-12-09 with
 * fixed Asia/Kolkata reset boundary, 1 free spin/day per signed-in verified account, zero paid spins,
 * and 350-coin daily account cap. Fail-closed gate remains enforced for any missing, expired,
 * invalid, or illustrative_unapproved bundle.
 */
export const APPROVED_PRODUCTION_LIVE_OPS_CONFIG: LiveOpsProductionConfigBundle | null = {
  metadata: {
    version: 'liveops-prod-v2.6.0',
    approvalStatus: 'approved_production',
    approverId: 'gunjan.bhatjiwale@gmail.com',
    approverRole: 'product_owner',
    approvedAt: '2026-12-09T00:00:00.000Z',
    effectiveStart: '2026-12-09T00:00:00.000Z',
    effectiveEnd: '2027-12-31T23:59:59.000Z',
    timezone: LIVE_OPS_TIMEZONE,
    eligibilityRules: {
      signedInVerifiedOnly: true,
      guestEligible: false,
      paidSpinsAllowed: false,
      maxSpinsPerAccountPerDay: 1,
      dailyAccountCoinCap: DAILY_LIVE_OPS_ACCOUNT_COIN_CAP,
    },
    changeHistory: [
      {
        version: 'liveops-prod-v2.6.0',
        changedAt: '2026-12-09T00:00:00.000Z',
        actorId: 'gunjan.bhatjiwale@gmail.com',
        actorRole: 'product_owner',
        summary:
          'Approved production activation of current coin values, Daily Lucky Draw odds (10–100 coins, 100% total weight), 350/day cap, and Asia/Kolkata daily reset.',
      },
    ],
  },
  luckyDrawBands: APPROVED_PRODUCTION_LUCKY_DRAW_BANDS,
};

export const ILLUSTRATIVE_LIVE_OPS_APPROVAL_METADATA: ConfigurationApprovalMetadata = {
  version: LIVE_OPS_CONFIG_VERSION,
  approvalStatus: LIVE_OPS_APPROVAL_STATUS,
  approverId: null,
  approverRole: null,
  approvedAt: null,
  effectiveStart: null,
  effectiveEnd: null,
  timezone: LIVE_OPS_TIMEZONE,
  eligibilityRules: {
    signedInVerifiedOnly: true,
    guestEligible: false,
    paidSpinsAllowed: false,
    maxSpinsPerAccountPerDay: 1,
    dailyAccountCoinCap: DAILY_LIVE_OPS_ACCOUNT_COIN_CAP,
  },
  changeHistory: [
    {
      version: LIVE_OPS_CONFIG_VERSION,
      changedAt: '2026-12-09T00:00:00.000Z',
      actorId: 'system',
      actorRole: 'engineering',
      summary: 'Illustrative non-production configuration; pending PO-015 production approval.',
    },
  ],
} as const;

export interface LiveOpsProductionGateResult {
  enabled: boolean;
  isProduction: boolean;
  isDemoMode: boolean;
  approvalStatus: RewardConfigApprovalStatus;
  configVersion: string;
  reason:
    | null
    | 'UNAPPROVED_PRODUCTION_REWARD_CONFIG'
    | 'MISSING_PRODUCTION_REWARD_CONFIG'
    | 'INVALID_PRODUCTION_REWARD_CONFIG'
    | 'EXPIRED_PRODUCTION_REWARD_CONFIG'
    | 'NOT_YET_EFFECTIVE_PRODUCTION_REWARD_CONFIG';
  missingFields: string[];
  approverId: string | null;
  approvedAt: string | null;
  effectiveStart: string | null;
  effectiveEnd: string | null;
}

/**
 * DEV-096 / DEV-097 / DEV-101 / AT-RWD-001 / AT-RWD-002:
 * Fail-closed production gate for Daily Draw & Live-Ops coin issuance.
 * - In production (`NODE_ENV === 'production'`): REQUIRES an explicitly approved, versioned,
 *   non-expired configuration with approver identity/role, approval timestamp, effective window,
 *   valid odds summing to 100%, and changeHistory.
 * - Outside production (dev/staging/test): enables isolated demo/staging mode clearly tagged
 *   `isDemoMode: true`, `approvalStatus: 'illustrative_unapproved'`.
 */
export function evaluateLiveOpsProductionGate(
  bundle: LiveOpsProductionConfigBundle | null = APPROVED_PRODUCTION_LIVE_OPS_CONFIG,
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
  nowMs: number = Date.now()
): LiveOpsProductionGateResult {
  const isProduction = env.NODE_ENV === 'production' || env.VITE_APP_ENV === 'production';

  const effectiveBundle: LiveOpsProductionConfigBundle = bundle ?? {
    metadata: ILLUSTRATIVE_LIVE_OPS_APPROVAL_METADATA,
    luckyDrawBands: DAILY_LUCKY_DRAW_CONFIG.bands,
  };
  const meta = effectiveBundle.metadata;
  const missingFields: string[] = [];

  if (!meta?.version?.trim()) missingFields.push('version');
  if (!meta?.timezone?.trim()) missingFields.push('timezone');
  if (!Array.isArray(effectiveBundle.luckyDrawBands) || effectiveBundle.luckyDrawBands.length === 0) {
    missingFields.push('luckyDrawBands');
  } else {
    const totalPct = effectiveBundle.luckyDrawBands.reduce((sum, b) => sum + b.probabilityPct, 0);
    const hasInvalidBand = effectiveBundle.luckyDrawBands.some(
      (b) => !b.id || !Number.isFinite(b.coins) || b.coins < 0 || !Number.isFinite(b.weight) || b.weight <= 0
    );
    if (totalPct !== 100 || hasInvalidBand) {
      missingFields.push('luckyDrawBands(sum=100,validWeights)');
    }
  }

  if (isProduction) {
    if (!bundle) {
      return {
        enabled: false,
        isProduction: true,
        isDemoMode: false,
        approvalStatus: 'illustrative_unapproved',
        configVersion: meta?.version || LIVE_OPS_CONFIG_VERSION,
        reason: 'UNAPPROVED_PRODUCTION_REWARD_CONFIG',
        missingFields: [
          'approvedProductionConfig',
          'approvalStatus=approved_production',
          'approverId',
          'approverRole',
          'approvedAt',
          'effectiveStart',
          'effectiveEnd',
        ],
        approverId: null,
        approvedAt: null,
        effectiveStart: null,
        effectiveEnd: null,
      };
    }

    if (meta.approvalStatus !== 'approved_production') {
      return {
        enabled: false,
        isProduction: true,
        isDemoMode: false,
        approvalStatus: meta.approvalStatus,
        configVersion: meta.version || LIVE_OPS_CONFIG_VERSION,
        reason: 'UNAPPROVED_PRODUCTION_REWARD_CONFIG',
        missingFields: ['approvalStatus=approved_production', ...missingFields],
        approverId: meta.approverId,
        approvedAt: meta.approvedAt,
        effectiveStart: meta.effectiveStart,
        effectiveEnd: meta.effectiveEnd,
      };
    }

    if (!meta.approverId?.trim()) missingFields.push('approverId');
    if (!meta.approverRole?.trim()) missingFields.push('approverRole');
    if (!meta.approvedAt || !Number.isFinite(Date.parse(meta.approvedAt))) {
      missingFields.push('approvedAt');
    }
    if (!meta.effectiveStart || !Number.isFinite(Date.parse(meta.effectiveStart))) {
      missingFields.push('effectiveStart');
    }
    if (!meta.effectiveEnd || !Number.isFinite(Date.parse(meta.effectiveEnd))) {
      missingFields.push('effectiveEnd');
    }
    if (!Array.isArray(meta.changeHistory) || meta.changeHistory.length === 0) {
      missingFields.push('changeHistory');
    }
    if (!meta.eligibilityRules || meta.eligibilityRules.paidSpinsAllowed !== false || meta.eligibilityRules.guestEligible !== false) {
      missingFields.push('eligibilityRules');
    }

    if (missingFields.length > 0) {
      return {
        enabled: false,
        isProduction: true,
        isDemoMode: false,
        approvalStatus: meta.approvalStatus,
        configVersion: meta.version || LIVE_OPS_CONFIG_VERSION,
        reason: 'INVALID_PRODUCTION_REWARD_CONFIG',
        missingFields,
        approverId: meta.approverId,
        approvedAt: meta.approvedAt,
        effectiveStart: meta.effectiveStart,
        effectiveEnd: meta.effectiveEnd,
      };
    }

    const startMs = Date.parse(meta.effectiveStart!);
    const endMs = Date.parse(meta.effectiveEnd!);
    if (nowMs < startMs) {
      return {
        enabled: false,
        isProduction: true,
        isDemoMode: false,
        approvalStatus: meta.approvalStatus,
        configVersion: meta.version,
        reason: 'NOT_YET_EFFECTIVE_PRODUCTION_REWARD_CONFIG',
        missingFields: [],
        approverId: meta.approverId,
        approvedAt: meta.approvedAt,
        effectiveStart: meta.effectiveStart,
        effectiveEnd: meta.effectiveEnd,
      };
    }
    if (nowMs > endMs) {
      return {
        enabled: false,
        isProduction: true,
        isDemoMode: false,
        approvalStatus: meta.approvalStatus,
        configVersion: meta.version,
        reason: 'EXPIRED_PRODUCTION_REWARD_CONFIG',
        missingFields: [],
        approverId: meta.approverId,
        approvedAt: meta.approvedAt,
        effectiveStart: meta.effectiveStart,
        effectiveEnd: meta.effectiveEnd,
      };
    }

    return {
      enabled: true,
      isProduction: true,
      isDemoMode: false,
      approvalStatus: 'approved_production',
      configVersion: meta.version,
      reason: null,
      missingFields: [],
      approverId: meta.approverId,
      approvedAt: meta.approvedAt,
      effectiveStart: meta.effectiveStart,
      effectiveEnd: meta.effectiveEnd,
    };
  }

  return {
    enabled: missingFields.length === 0,
    isProduction: false,
    isDemoMode: meta.approvalStatus !== 'approved_production',
    approvalStatus: meta.approvalStatus,
    configVersion: meta.version || LIVE_OPS_CONFIG_VERSION,
    reason: missingFields.length > 0 ? 'INVALID_PRODUCTION_REWARD_CONFIG' : null,
    missingFields,
    approverId: meta.approverId,
    approvedAt: meta.approvedAt,
    effectiveStart: meta.effectiveStart,
    effectiveEnd: meta.effectiveEnd,
  };
}

// ============================================================================
// Server-Authoritative IST Calendar & Weekly Window Helpers
// ============================================================================

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Returns YYYY-MM-DD in Asia/Kolkata (IST) using server timestamp only. */
export function getIstDateKey(nowMs: number = Date.now()): string {
  return formatDateKeyInTimezone(nowMs, LIVE_OPS_TIMEZONE);
}

/** Returns exact UTC epoch ms of the next 00:00:00.000 IST boundary after `nowMs`. */
export function getNextIstMidnightMs(nowMs: number = Date.now()): number {
  const istShifted = nowMs + IST_OFFSET_MS;
  const dayMs = 24 * 60 * 60 * 1000;
  const nextDayStartShifted = (Math.floor(istShifted / dayMs) + 1) * dayMs;
  return nextDayStartShifted - IST_OFFSET_MS;
}

/** Returns YYYY-MM-DD for the IST calendar day immediately preceding `istDateKey`. */
export function getPreviousDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const utc = Date.UTC(y, (m || 1) - 1, d || 1) - 24 * 60 * 60 * 1000;
  return new Date(utc).toISOString().slice(0, 10);
}

export interface IstWeeklyWindow {
  weekId: string; // e.g., "2026-W49-IST"
  startAtMs: number; // Monday 00:00:00.000 IST
  endAtMs: number; // Sunday 23:59:59.999 IST
  freezeAtMs: number; // Same as endAtMs
  timezone: typeof LIVE_OPS_TIMEZONE;
  label: string;
}

/**
 * Deterministic ISO-week window aligned to Asia/Kolkata (Monday 00:00 IST -> Sunday 23:59:59.999 IST).
 */
export function getIstWeeklyTournamentWindow(nowMs: number = Date.now()): IstWeeklyWindow {
  const istShifted = new Date(nowMs + IST_OFFSET_MS);
  const year = istShifted.getUTCFullYear();
  const month = istShifted.getUTCMonth();
  const day = istShifted.getUTCDate();
  const dow = istShifted.getUTCDay(); // 0=Sun..6=Sat
  const daysSinceMonday = (dow + 6) % 7;

  const mondayUtcShifted = Date.UTC(year, month, day - daysSinceMonday, 0, 0, 0, 0);
  const startAtMs = mondayUtcShifted - IST_OFFSET_MS;
  const endAtMs = startAtMs + 7 * 24 * 60 * 60 * 1000 - 1;

  // ISO week number on IST Monday date
  const mondayDate = new Date(mondayUtcShifted);
  const jan4 = new Date(Date.UTC(mondayDate.getUTCFullYear(), 0, 4));
  const jan4Dow = (jan4.getUTCDay() + 6) % 7;
  const week1Monday = Date.UTC(mondayDate.getUTCFullYear(), 0, 4 - jan4Dow);
  const weekNum = Math.floor((mondayUtcShifted - week1Monday) / (7 * 24 * 60 * 60 * 1000)) + 1;
  const weekId = `${mondayDate.getUTCFullYear()}-W${String(Math.max(1, weekNum)).padStart(2, '0')}-IST`;

  const startLabel = new Date(mondayUtcShifted).toISOString().slice(0, 10);
  const endLabel = new Date(mondayUtcShifted + 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  return {
    weekId,
    startAtMs,
    endAtMs,
    freezeAtMs: endAtMs,
    timezone: LIVE_OPS_TIMEZONE,
    label: `${startLabel} – ${endLabel} (IST)`,
  };
}

// ============================================================================
// FE-020: Daily Lucky Draw Circle (Published Odds, Zero Paid Spins)
// ============================================================================

export interface LuckyDrawBand {
  id: string;
  label: string;
  coins: number;
  weight: number;
  probabilityPct: number;
  color: string;
}

export const DAILY_LUCKY_DRAW_CONFIG = {
  version: 'v2.1-draw-1',
  approvalStatus: LIVE_OPS_APPROVAL_STATUS,
  timezone: LIVE_OPS_TIMEZONE,
  maxSpinsPerAccountPerDay: 1,
  guestEligible: false,
  paidSpinsAllowed: false,
  coinPurchasedSpinsAllowed: false,
  cashConversionAllowed: false,
  bands: APPROVED_PRODUCTION_LUCKY_DRAW_BANDS,
} as const;

export const LUCKY_DRAW_TOTAL_WEIGHT = DAILY_LUCKY_DRAW_CONFIG.bands.reduce(
  (sum, b) => sum + b.weight,
  0
);

// ============================================================================
// FE-021: Six-Day Daily Sign-In & Verified Play Streak
// ============================================================================

export interface StreakDayReward {
  day: 1 | 2 | 3 | 4 | 5 | 6;
  label: string;
  coins: number;
  xp: number;
  isCycleBonus?: boolean;
}

export const SIX_DAY_STREAK_CONFIG = {
  version: 'v2.1-streak-1',
  approvalStatus: LIVE_OPS_APPROVAL_STATUS,
  timezone: LIVE_OPS_TIMEZONE,
  cycleLengthDays: 6,
  /** Explicitly disabled until separately approved (Section 16.3 & 22) */
  allowGraceDay: false,
  /** Login alone NEVER counts; requires >= 1 qualifying backend-verified ranked run */
  requireQualifyingVerifiedRun: true,
  qualifyingMinimums: {
    eligibleModes: ['marathon', 'sprint', 'ultra'] as readonly GameMode[],
    minScoreOrLines: { minScore: 100, minLines: 1 },
  },
  days: [
    { day: 1, label: 'Day 1', coins: 10, xp: 30 },
    { day: 2, label: 'Day 2', coins: 15, xp: 40 },
    { day: 3, label: 'Day 3', coins: 20, xp: 50 },
    { day: 4, label: 'Day 4', coins: 25, xp: 60 },
    { day: 5, label: 'Day 5', coins: 35, xp: 80 },
    { day: 6, label: 'Day 6 Bonus', coins: 60, xp: 150, isCycleBonus: true },
  ] as readonly StreakDayReward[],
} as const;

// ============================================================================
// FE-023: Treasure Trail / Linear Milestone Path
// ============================================================================

export type TreasureTrailMetric =
  | 'verified_games'
  | 'verified_lines'
  | 'best_verified_score'
  | 'achievements_unlocked';

export interface TreasureTrailNode {
  step: number;
  id: string;
  title: string;
  description: string;
  metric: TreasureTrailMetric;
  target: number;
  rewardCoins: number;
  rewardXp: number;
  rewardCosmeticId?: string;
  rewardBadgeId?: string;
  rewardBadgeLabel?: string;
  repeatability: 'once_per_account';
}

export const TREASURE_TRAIL_CONFIG = {
  version: 'v2.1-trail-1',
  approvalStatus: LIVE_OPS_APPROVAL_STATUS,
  allowPaidSkip: false,
  nodes: [
    {
      step: 1,
      id: 'trail_step_1',
      title: 'First Launch',
      description: 'Complete 1 verified ranked arcade run.',
      metric: 'verified_games',
      target: 1,
      rewardCoins: 15,
      rewardXp: 50,
      repeatability: 'once_per_account',
    },
    {
      step: 2,
      id: 'trail_step_2',
      title: 'Line Breaker',
      description: 'Clear 25 cumulative verified lines.',
      metric: 'verified_lines',
      target: 25,
      rewardCoins: 20,
      rewardXp: 75,
      repeatability: 'once_per_account',
    },
    {
      step: 3,
      id: 'trail_step_3',
      title: 'Cabinet Rising',
      description: 'Reach 5,000+ verified points in a single run.',
      metric: 'best_verified_score',
      target: 5000,
      rewardCoins: 25,
      rewardXp: 100,
      repeatability: 'once_per_account',
    },
    {
      step: 4,
      id: 'trail_step_4',
      title: 'Steady Rhythm',
      description: 'Finish 5 verified ranked sessions.',
      metric: 'verified_games',
      target: 5,
      rewardCoins: 30,
      rewardXp: 125,
      repeatability: 'once_per_account',
    },
    {
      step: 5,
      id: 'trail_step_5',
      title: 'Retro Scanlines Vault',
      description: 'Clear 100 cumulative verified lines to unlock CRT Scanlines Frame (+35 coins if owned).',
      metric: 'verified_lines',
      target: 100,
      rewardCoins: 15,
      rewardXp: 150,
      rewardCosmeticId: 'cos_fx_scanlines',
      repeatability: 'once_per_account',
    },
    {
      step: 6,
      id: 'trail_step_6',
      title: 'Badge Collector',
      description: 'Unlock 3 server-verified achievements.',
      metric: 'achievements_unlocked',
      target: 3,
      rewardCoins: 40,
      rewardXp: 175,
      repeatability: 'once_per_account',
    },
    {
      step: 7,
      id: 'trail_step_7',
      title: 'Matrix Veteran',
      description: 'Clear 250 cumulative verified lines.',
      metric: 'verified_lines',
      target: 250,
      rewardCoins: 50,
      rewardXp: 225,
      repeatability: 'once_per_account',
    },
    {
      step: 8,
      id: 'trail_step_8',
      title: 'Trail Summit',
      description: 'Score 15,000+ verified points to earn the Trail Master badge.',
      metric: 'best_verified_score',
      target: 15000,
      rewardCoins: 75,
      rewardXp: 300,
      rewardBadgeId: 'trail_master_v21',
      rewardBadgeLabel: 'Trail Master',
      repeatability: 'once_per_account',
    },
  ] as readonly TreasureTrailNode[],
} as const;

// ============================================================================
// FE-024: Weekly Asynchronous Tournaments
// ============================================================================

export type TournamentMode = 'marathon' | 'sprint' | 'ultra';

export interface TournamentRewardTier {
  minRank: number;
  maxRank: number;
  label: string;
  coins: number;
  xp: number;
}

export const WEEKLY_TOURNAMENT_CONFIG = {
  version: 'v2.1-tourn-1',
  approvalStatus: LIVE_OPS_APPROVAL_STATUS,
  timezone: LIVE_OPS_TIMEZONE,
  eligibleModes: ['marathon', 'sprint', 'ultra'] as readonly TournamentMode[],
  zenExcluded: true,
  entryPolicy: 'best_valid_result_per_account' as const,
  revivedRunsEligible: true,
  revivedDisclosureText: 'Revived runs remain eligible under approved policy and are visibly marked.',
  tieBreakRules: {
    marathon: 'Highest verified score -> Most verified lines -> Earliest submission timestamp',
    sprint: 'Completed 40L only -> Fastest completion time -> Highest score -> Earliest submission timestamp',
    ultra: 'Highest verified score -> Most verified lines -> Earliest submission timestamp',
  },
  rewardTiers: [
    { minRank: 1, maxRank: 1, label: '1st Place', coins: 100, xp: 300 },
    { minRank: 2, maxRank: 2, label: '2nd Place', coins: 60, xp: 200 },
    { minRank: 3, maxRank: 3, label: '3rd Place', coins: 40, xp: 150 },
    { minRank: 4, maxRank: 10, label: 'Top 10', coins: 20, xp: 75 },
    { minRank: 11, maxRank: 999999, label: 'Finisher', coins: 10, xp: 25 },
  ] as readonly TournamentRewardTier[],
} as const;

export function getTournamentRewardForRank(rank: number): TournamentRewardTier {
  return (
    WEEKLY_TOURNAMENT_CONFIG.rewardTiers.find((t) => rank >= t.minRank && rank <= t.maxRank) ||
    WEEKLY_TOURNAMENT_CONFIG.rewardTiers[WEEKLY_TOURNAMENT_CONFIG.rewardTiers.length - 1]
  );
}

// ============================================================================
// FE-026: Block Collection Album & Cosmetic Sets (Non-Competitive Badges Only)
// ============================================================================

export interface CosmeticCollectionSet {
  id: string;
  name: string;
  description: string;
  itemIds: readonly string[];
  completionBadgeId: string;
  completionBadgeName: string;
  /** Enforced: set completion grants a non-competitive badge only, zero uncapped coin loops */
  rewardCoins: 0;
  gameplayAdvantage: false;
}

export const COSMETIC_UNLOCK_SOURCES: Record<string, string> = {
  cos_theme_ember: 'Earned-Coin Shop (60 Coins)',
  cos_theme_aurora: 'Earned-Coin Shop (75 Coins)',
  cos_theme_obsidian: 'Earned-Coin Shop (100 Coins)',
  cos_skin_crystal: 'Earned-Coin Shop (45 Coins)',
  cos_skin_wireframe: 'Earned-Coin Shop (50 Coins)',
  cos_skin_holo: 'Earned-Coin Shop (80 Coins)',
  cos_fx_scanlines: 'Treasure Trail Step 5 or Earned-Coin Shop (35 Coins)',
  cos_fx_ambient_glow: 'Earned-Coin Shop (40 Coins)',
};

export const COSMETIC_COLLECTION_SETS: readonly CosmeticCollectionSet[] = [
  {
    id: 'set_forge_frame',
    name: 'Forge & Frame Set',
    description: 'Pair molten volcanic styling with authentic CRT monitor scanlines.',
    itemIds: ['cos_theme_ember', 'cos_fx_scanlines'],
    completionBadgeId: 'badge_set_forge_frame',
    completionBadgeName: 'Forge & Frame Curator',
    rewardCoins: 0,
    gameplayAdvantage: false,
  },
  {
    id: 'set_prism_lab',
    name: 'Prism Lab Set',
    description: 'Complete the polar Aurora theme alongside Crystal Bevel and Vector Wireframe skins.',
    itemIds: ['cos_theme_aurora', 'cos_skin_crystal', 'cos_skin_wireframe'],
    completionBadgeId: 'badge_set_prism_lab',
    completionBadgeName: 'Prism Architect',
    rewardCoins: 0,
    gameplayAdvantage: false,
  },
  {
    id: 'set_championship_vault',
    name: 'Championship Vault Set',
    description: 'Assemble Obsidian Gold, Prism Foil blocks, and Cabinet Rim Glow.',
    itemIds: ['cos_theme_obsidian', 'cos_skin_holo', 'cos_fx_ambient_glow'],
    completionBadgeId: 'badge_set_championship_vault',
    completionBadgeName: 'Vault Sovereign',
    rewardCoins: 0,
    gameplayAdvantage: false,
  },
] as const;

// ============================================================================
// FE-027: Weekend / Seasonal Limited-Time Individual Events
// ============================================================================

export type SeasonalEventMetric =
  | 'event_lines_cleared'
  | 'event_marathon_best_score'
  | 'event_sprint_completed';

export interface SeasonalEventDefinition {
  id: string;
  title: string;
  description: string;
  eligibleModes: readonly GameMode[];
  metric: SeasonalEventMetric;
  target: number;
  rewardCoins: number;
  rewardXp: number;
  startAtMs: number;
  endAtMs: number;
  timezone: typeof LIVE_OPS_TIMEZONE;
  status: 'scheduled' | 'active' | 'ended';
  paidEntryAllowed: false;
  cashPrizeAllowed: false;
}

/**
 * Generates deterministic server-scheduled individual events for the current IST week.
 * No cash prizes, no paid entry, strictly asynchronous individual objectives.
 */
export function getSeasonalEventsForTimestamp(nowMs: number = Date.now()): SeasonalEventDefinition[] {
  const week = getIstWeeklyTournamentWindow(nowMs);
  const dayMs = 24 * 60 * 60 * 1000;
  // Saturday 00:00 IST -> Sunday 23:59:59.999 IST
  const weekendStartMs = week.startAtMs + 5 * dayMs;
  const weekendEndMs = week.endAtMs;

  const statusFor = (start: number, end: number): 'scheduled' | 'active' | 'ended' => {
    if (nowMs < start) return 'scheduled';
    if (nowMs > end) return 'ended';
    return 'active';
  };

  return [
    {
      id: `evt_precision_blitz_${week.weekId}`,
      title: 'Weekly Precision Blitz',
      description: 'Clear 40 verified lines across Marathon, Sprint 40L, or Ultra 2M this week.',
      eligibleModes: ['marathon', 'sprint', 'ultra'],
      metric: 'event_lines_cleared',
      target: 40,
      rewardCoins: 35,
      rewardXp: 120,
      startAtMs: week.startAtMs,
      endAtMs: week.endAtMs,
      timezone: LIVE_OPS_TIMEZONE,
      status: statusFor(week.startAtMs, week.endAtMs),
      paidEntryAllowed: false,
      cashPrizeAllowed: false,
    },
    {
      id: `evt_weekend_marathon_${week.weekId}`,
      title: 'Weekend Marathon Endurance',
      description: 'Post a verified Marathon score of 3,000+ points during the Sat–Sun IST weekend window.',
      eligibleModes: ['marathon'],
      metric: 'event_marathon_best_score',
      target: 3000,
      rewardCoins: 40,
      rewardXp: 150,
      startAtMs: weekendStartMs,
      endAtMs: weekendEndMs,
      timezone: LIVE_OPS_TIMEZONE,
      status: statusFor(weekendStartMs, weekendEndMs),
      paidEntryAllowed: false,
      cashPrizeAllowed: false,
    },
    {
      id: `evt_sprint_trial_${week.weekId}`,
      title: 'Sprint 40L Time Trial',
      description: 'Complete 1 verified Sprint 40L run during this IST week.',
      eligibleModes: ['sprint'],
      metric: 'event_sprint_completed',
      target: 1,
      rewardCoins: 30,
      rewardXp: 100,
      startAtMs: week.startAtMs,
      endAtMs: week.endAtMs,
      timezone: LIVE_OPS_TIMEZONE,
      status: statusFor(week.startAtMs, week.endAtMs),
      paidEntryAllowed: false,
      cashPrizeAllowed: false,
    },
  ];
}

// ============================================================================
// FE-028: Deterministic Server-Authoritative Player Level & XP Curve
// ============================================================================

export interface PlayerLevelSummary {
  level: number;
  title: string;
  totalXp: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
  progressPct: number;
  curveFormula: string;
}

const LEVEL_TITLES: readonly { minLevel: number; title: string }[] = [
  { minLevel: 25, title: 'Blocato Immortal' },
  { minLevel: 18, title: 'Grandmaster Architect' },
  { minLevel: 12, title: 'Matrix Sovereign' },
  { minLevel: 8, title: 'Velocity Tactician' },
  { minLevel: 4, title: 'Arcade Contender' },
  { minLevel: 1, title: 'Cabinet Rookie' },
];

export function xpRequiredForLevelStep(level: number): number {
  return 150 + Math.max(0, level - 1) * 100;
}

/**
 * Pure deterministic player level calculation from server-authoritative XP.
 */
export function computePlayerLevelFromXp(totalXp: number): PlayerLevelSummary {
  const safeXp = Math.max(0, Math.floor(Number.isFinite(totalXp) ? totalXp : 0));
  let level = 1;
  let remaining = safeXp;

  while (remaining >= xpRequiredForLevelStep(level) && level < 100) {
    remaining -= xpRequiredForLevelStep(level);
    level += 1;
  }

  const xpForNextLevel = xpRequiredForLevelStep(level);
  const progressPct = Math.min(100, Math.round((remaining / xpForNextLevel) * 100));
  const titleEntry = LEVEL_TITLES.find((t) => level >= t.minLevel) || LEVEL_TITLES[LEVEL_TITLES.length - 1];

  return {
    level,
    title: titleEntry.title,
    totalXp: safeXp,
    xpIntoLevel: remaining,
    xpForNextLevel,
    progressPct,
    curveFormula: 'XP per level = 150 + (level - 1) * 100',
  };
}

export interface ProfilePrivacySettings {
  showVerifiedStatsPublic: boolean;
  showCollectionPublic: boolean;
  showPersonalBestsPublic: boolean;
}

export const DEFAULT_PROFILE_PRIVACY: ProfilePrivacySettings = {
  showVerifiedStatsPublic: true,
  showCollectionPublic: true,
  showPersonalBestsPublic: true,
};
