/**
 * Blocato® Arcade - Free-to-Play Milestone & Gameplay Retention Coin Economy Configuration
 * (v1.6: FE-015..FE-019 + v2.5: PO-009..PO-012, FIX-003, FIX-004, DEV-056, DEV-058, DEV-076)
 *
 * Implements:
 * - FE-015 / PO-011: Free-to-play policy (no paid coins, subscriptions, ad-based coins, or pay-to-win)
 * - PO-009: Gold Coins earned via BOTH milestone rewards AND repeatable gameplay retention rewards
 * - PO-010: Signed-in verified accounts only; guests cannot hold or earn Gold Coins
 * - FE-017 / FIX-003: Milestone classification, retention thresholds, daily retention & combined caps
 * - FE-019 / FIX-004: Explicit separation of Illustrative vs Approved Production config with
 *   fail-closed production gate (production NEVER silently falls back to illustrative payouts)
 */

import type { GameMode } from '../types/tetris';

export type MilestoneRewardClass = 'one_time_account' | 'repeatable_gameplay';
export type MilestoneFrequency = 'once_per_account' | 'once_per_session' | 'once_per_day';
export type MilestoneConditionType =
  | 'first_completed_game'
  | 'min_lines_in_session'
  | 'sprint_40_complete'
  | 'ultra_2m_complete';

export interface CoinMilestoneDefinition {
  id: string;
  name: string;
  description: string;
  rewardClass: MilestoneRewardClass;
  frequency: MilestoneFrequency;
  /** Maximum claims per frequency window (1 for once_per_account / once_per_session; N for daily cap) */
  maxClaimsPerPeriod: number;
  /** IANA reset timezone for periodic caps (e.g. 'UTC') */
  resetTimezone: string;
  eligibleModes: readonly GameMode[];
  conditionType: MilestoneConditionType;
  /** Threshold value when conditionType requires one (e.g. 10 or 40 lines) */
  thresholdValue?: number;
  /** Gold Coins awarded when verified by backend replay */
  coins: number;
}

export interface FreeToPlayPolicy {
  readonly freeToPlayOnly: true;
  readonly allCoreModesFree: true;
  readonly paidCoinPurchasesEnabled: false;
  readonly subscriptionsEnabled: false;
  readonly adBasedCoinRewardsEnabled: false;
  readonly payToWinAdvantagesEnabled: false;
  readonly policySummary: string;
}

export const FREE_TO_PLAY_POLICY: FreeToPlayPolicy = {
  freeToPlayOnly: true,
  allCoreModesFree: true,
  paidCoinPurchasesEnabled: false,
  subscriptionsEnabled: false,
  adBasedCoinRewardsEnabled: false,
  payToWinAdvantagesEnabled: false,
  policySummary:
    'Free-to-play arcade: all four modes are free, and Gold Coins are earned strictly through server-verified in-game milestones — never purchased.',
} as const;

export interface GameplayRetentionPolicy {
  readonly enabled: boolean;
  /** Coins awarded per qualifying verified completed session (illustrative until PO sign-off) */
  readonly coinsPerQualifyingSession: number;
  /** Modes eligible for repeatable gameplay retention rewards (Zen excluded unless approved) */
  readonly eligibleModes: readonly GameMode[];
  /** Anti-abuse qualification threshold: minimum verified active play duration in ms */
  readonly minVerifiedActiveDurationMs: number;
  /** Anti-abuse qualification threshold: minimum verified grounded placements in replay */
  readonly minVerifiedPlacements: number;
  /** Whether an early top-out below thresholds qualifies (default false pending PO-009/Section 43) */
  readonly allowEarlyTopOutQualification: boolean;
  /** Maximum retention rewards an account may earn per server calendar day */
  readonly dailyRetentionRewardCountCap: number;
  /** Maximum retention coins an account may earn per server calendar day */
  readonly dailyRetentionCoinCap: number;
  /** Combined daily coin issuance cap across retention + milestones + Live Ops per account */
  readonly combinedDailyCoinIssuanceCap: number;
  /** Whether a qualifying session can earn both retention + independently satisfied milestones */
  readonly stackWithMilestones: boolean;
  /** IANA reset timezone aligned with Live Ops (Asia/Kolkata IST by default per FIX-004) */
  readonly resetTimezone: string;
  /** Retention window for unsettled/pending intents before manual support review */
  readonly pendingIntentExpiryMs: number;
}

export interface CoinEconomyConfigBundle {
  readonly configVersion: string;
  readonly approvalStatus: 'illustrative_unapproved' | 'approved_production';
  /** ISO-8601 UTC effective date required for approved production configuration (FIX-004) */
  readonly effectiveDate?: string;
  readonly freeToPlayPolicy: FreeToPlayPolicy;
  /** Fixed centrally configured coin price for the single allowed revive (Section 5.2 / 10) */
  readonly reviveCostCoins: number;
  /** Maximum revives allowed per competitive session */
  readonly maxRevivesPerSession: number;
  /** Deterministic board recovery rule: top N occupied visible rows cleared with 0 score/line credit */
  readonly reviveClearTopOccupiedRows: number;
  /** Whether Zen mode is eligible for coin milestones/retention (default false per Section 2 / 37.1) */
  readonly zenCoinEligible: boolean;
  /** Whether milestone coins verified during a run may fund that same run's revive */
  readonly allowSameRunMilestoneRevive: boolean;
  /** Default IANA timezone used to evaluate daily caps & resets (Asia/Kolkata per FIX-004) */
  readonly defaultResetTimezone: string;
  /** v2.5 PO-009 repeatable gameplay retention policy */
  readonly retentionPolicy: GameplayRetentionPolicy;
  readonly guestPolicy: {
    readonly canHoldWallet: false;
    readonly canEarnCoins: false;
    readonly canRevive: false;
    readonly retroactiveGuestConversionAllowed: false;
    readonly disclosureText: string;
  };
  readonly milestones: readonly CoinMilestoneDefinition[];
}

/**
 * Section 5.1 Illustrative Milestone Catalogue — NOT approved production values.
 * Kept strictly separated from APPROVED_PRODUCTION_COIN_ECONOMY per FE-019.
 */
export const ILLUSTRATIVE_MILESTONE_CATALOGUE: readonly CoinMilestoneDefinition[] = [
  {
    id: 'ms_first_completed_game',
    name: 'First Completed Game',
    description: 'Finish your first verified ranked run (Marathon, Sprint 40L, or Ultra 2M).',
    rewardClass: 'one_time_account',
    frequency: 'once_per_account',
    maxClaimsPerPeriod: 1,
    resetTimezone: 'UTC',
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    conditionType: 'first_completed_game',
    coins: 20,
  },
  {
    id: 'ms_first_40_line_clear',
    name: 'First 40-Line Clear',
    description: 'Clear at least 40 verified lines in a single eligible ranked game.',
    rewardClass: 'one_time_account',
    frequency: 'once_per_account',
    maxClaimsPerPeriod: 1,
    resetTimezone: 'UTC',
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    conditionType: 'min_lines_in_session',
    thresholdValue: 40,
    coins: 25,
  },
  {
    id: 'ms_session_10_lines',
    name: 'Clear 10 Lines in One Game',
    description: 'Clear 10 or more verified lines during an eligible ranked game.',
    rewardClass: 'repeatable_gameplay',
    frequency: 'once_per_session',
    maxClaimsPerPeriod: 1,
    resetTimezone: 'UTC',
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    conditionType: 'min_lines_in_session',
    thresholdValue: 10,
    coins: 10,
  },
  {
    id: 'ms_complete_sprint_40',
    name: 'Complete Sprint 40L',
    description: 'Finish all 40 lines in a verified Sprint 40L run.',
    rewardClass: 'repeatable_gameplay',
    frequency: 'once_per_session',
    maxClaimsPerPeriod: 1,
    resetTimezone: 'UTC',
    eligibleModes: ['sprint'],
    conditionType: 'sprint_40_complete',
    thresholdValue: 40,
    coins: 30,
  },
  {
    id: 'ms_complete_ultra_2m',
    name: 'Complete Ultra 2M Round',
    description: 'Complete a full verified 2-minute Ultra 2M round.',
    rewardClass: 'repeatable_gameplay',
    frequency: 'once_per_session',
    maxClaimsPerPeriod: 1,
    resetTimezone: 'UTC',
    eligibleModes: ['ultra'],
    conditionType: 'ultra_2m_complete',
    coins: 20,
  },
  {
    id: 'ms_daily_20_line_mastery',
    name: 'Daily 20-Line Mastery',
    description: 'Clear 20+ verified lines in one ranked game (resets daily at 00:00 UTC).',
    rewardClass: 'repeatable_gameplay',
    frequency: 'once_per_day',
    maxClaimsPerPeriod: 1,
    resetTimezone: 'UTC',
    eligibleModes: ['marathon', 'sprint', 'ultra'],
    conditionType: 'min_lines_in_session',
    thresholdValue: 20,
    coins: 25,
  },
] as const;

export const ILLUSTRATIVE_RETENTION_POLICY: GameplayRetentionPolicy = {
  enabled: true,
  coinsPerQualifyingSession: 10,
  eligibleModes: ['marathon', 'sprint', 'ultra'],
  minVerifiedActiveDurationMs: 15_000,
  minVerifiedPlacements: 5,
  allowEarlyTopOutQualification: false,
  dailyRetentionRewardCountCap: 10,
  dailyRetentionCoinCap: 100,
  combinedDailyCoinIssuanceCap: 350,
  stackWithMilestones: true,
  resetTimezone: 'Asia/Kolkata',
  pendingIntentExpiryMs: 30 * 24 * 60 * 60 * 1000, // 30 days
} as const;

export const APPROVED_MILESTONE_CATALOGUE: readonly CoinMilestoneDefinition[] =
  ILLUSTRATIVE_MILESTONE_CATALOGUE.map((milestone) => ({
    ...milestone,
    resetTimezone: 'Asia/Kolkata',
    description:
      milestone.id === 'ms_daily_20_line_mastery'
        ? 'Clear 20+ verified lines in one ranked game (resets daily at 00:00 IST).'
        : milestone.description,
  }));

export const APPROVED_RETENTION_POLICY: GameplayRetentionPolicy = {
  ...ILLUSTRATIVE_RETENTION_POLICY,
  resetTimezone: 'Asia/Kolkata',
} as const;

/**
 * Approved production coin economy configuration (FE-019 / PO-009 / PO-010 / FIX-004).
 * Activated per Product Owner sign-off (gunjan.bhatjiwale@gmail.com, 2026-12-09) using
 * the established coin amounts, caps, eligibility rules, and Asia/Kolkata reset timezone.
 */
export const APPROVED_PRODUCTION_COIN_ECONOMY: CoinEconomyConfigBundle | null = {
  configVersion: 'coin-economy-v2.6-approved',
  approvalStatus: 'approved_production',
  effectiveDate: '2026-12-09T00:00:00.000Z',
  freeToPlayPolicy: FREE_TO_PLAY_POLICY,
  reviveCostCoins: 50,
  maxRevivesPerSession: 1,
  reviveClearTopOccupiedRows: 4,
  zenCoinEligible: false,
  allowSameRunMilestoneRevive: true,
  defaultResetTimezone: 'Asia/Kolkata',
  retentionPolicy: APPROVED_RETENTION_POLICY,
  guestPolicy: {
    canHoldWallet: false,
    canEarnCoins: false,
    canRevive: false,
    retroactiveGuestConversionAllowed: false,
    disclosureText:
      'Gold Coins and ranked Revive are available only for verified signed-in accounts. Guests play locally without a wallet, coin accrual, or retroactive coin conversion on signup.',
  },
  milestones: APPROVED_MILESTONE_CATALOGUE,
};

/**
 * Illustrative baseline bundle retained strictly for non-production reference and
 * fail-closed production gate verification tests (FIX-004).
 */
export const ILLUSTRATIVE_COIN_ECONOMY_BUNDLE: CoinEconomyConfigBundle = {
  configVersion: 'coin-economy-v2.5-illustrative',
  approvalStatus: 'illustrative_unapproved',
  freeToPlayPolicy: FREE_TO_PLAY_POLICY,
  reviveCostCoins: 50,
  maxRevivesPerSession: 1,
  reviveClearTopOccupiedRows: 4,
  zenCoinEligible: false,
  allowSameRunMilestoneRevive: true,
  defaultResetTimezone: 'Asia/Kolkata',
  retentionPolicy: ILLUSTRATIVE_RETENTION_POLICY,
  guestPolicy: {
    canHoldWallet: false,
    canEarnCoins: false,
    canRevive: false,
    retroactiveGuestConversionAllowed: false,
    disclosureText:
      'Gold Coins and ranked Revive are available only for verified signed-in accounts. Guests play locally without a wallet, coin accrual, or retroactive coin conversion on signup.',
  },
  milestones: ILLUSTRATIVE_MILESTONE_CATALOGUE,
};

/**
 * Resolves the active economy configuration: prefers approved production config when signed off,
 * otherwise falls back to the clearly marked illustrative configuration bundle (gated in production).
 */
export const ACTIVE_COIN_ECONOMY_CONFIG: CoinEconomyConfigBundle =
  APPROVED_PRODUCTION_COIN_ECONOMY ?? ILLUSTRATIVE_COIN_ECONOMY_BUNDLE;

export interface ProductionConfigGateResult {
  issuanceAllowed: boolean;
  isProduction: boolean;
  approvalStatus: CoinEconomyConfigBundle['approvalStatus'];
  configVersion: string;
  reason: string | null;
  missingFields: string[];
}

/**
 * FIX-004 / DEV-058 — Fail-Closed Production Coin Issuance Gate.
 * - Outside production (dev/staging/test): allows illustrative bundle while tagging `illustrative_unapproved`.
 * - In `NODE_ENV === 'production'`: refuses to issue coins unless `approvalStatus === 'approved_production'`
 *   AND every mandatory governance field (version, effectiveDate, timezone, eligibleModes, retention amount,
 *   qualification thresholds, daily retention cap, combined daily cap) is explicitly valid.
 *   Gameplay and score submission remain unaffected.
 */
export function evaluateProductionCoinIssuanceGate(
  config: CoinEconomyConfigBundle = ACTIVE_COIN_ECONOMY_CONFIG,
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {}
): ProductionConfigGateResult {
  const isProduction = env.NODE_ENV === 'production';
  const missingFields: string[] = [];

  if (!config.configVersion?.trim()) missingFields.push('configVersion');
  if (!config.defaultResetTimezone?.trim()) missingFields.push('defaultResetTimezone');
  const rp = config.retentionPolicy;
  if (!rp) {
    missingFields.push('retentionPolicy');
  } else {
    if (!rp.resetTimezone?.trim()) missingFields.push('retentionPolicy.resetTimezone');
    if (!Array.isArray(rp.eligibleModes) || rp.eligibleModes.length === 0) {
      missingFields.push('retentionPolicy.eligibleModes');
    }
    if (!Number.isInteger(rp.coinsPerQualifyingSession) || rp.coinsPerQualifyingSession <= 0) {
      missingFields.push('retentionPolicy.coinsPerQualifyingSession');
    }
    if (!Number.isInteger(rp.minVerifiedPlacements) || rp.minVerifiedPlacements < 1) {
      missingFields.push('retentionPolicy.minVerifiedPlacements');
    }
    if (!Number.isFinite(rp.minVerifiedActiveDurationMs) || rp.minVerifiedActiveDurationMs < 0) {
      missingFields.push('retentionPolicy.minVerifiedActiveDurationMs');
    }
    if (!Number.isInteger(rp.dailyRetentionRewardCountCap) || rp.dailyRetentionRewardCountCap < 1) {
      missingFields.push('retentionPolicy.dailyRetentionRewardCountCap');
    }
    if (!Number.isInteger(rp.dailyRetentionCoinCap) || rp.dailyRetentionCoinCap < 1) {
      missingFields.push('retentionPolicy.dailyRetentionCoinCap');
    }
    if (
      !Number.isInteger(rp.combinedDailyCoinIssuanceCap) ||
      rp.combinedDailyCoinIssuanceCap < rp.dailyRetentionCoinCap
    ) {
      missingFields.push('retentionPolicy.combinedDailyCoinIssuanceCap');
    }
  }

  if (isProduction) {
    if (config.approvalStatus !== 'approved_production') {
      return {
        issuanceAllowed: false,
        isProduction: true,
        approvalStatus: config.approvalStatus,
        configVersion: config.configVersion,
        reason: 'UNAPPROVED_PRODUCTION_ECONOMY_CONFIG',
        missingFields: ['approvalStatus=approved_production', ...(config.effectiveDate ? [] : ['effectiveDate']), ...missingFields],
      };
    }
    if (!config.effectiveDate || !/^\d{4}-\d{2}-\d{2}/.test(config.effectiveDate)) {
      missingFields.push('effectiveDate');
    }
    if (missingFields.length > 0) {
      return {
        issuanceAllowed: false,
        isProduction: true,
        approvalStatus: config.approvalStatus,
        configVersion: config.configVersion,
        reason: 'INVALID_PRODUCTION_ECONOMY_CONFIG',
        missingFields,
      };
    }
  }

  return {
    issuanceAllowed: missingFields.length === 0,
    isProduction,
    approvalStatus: config.approvalStatus,
    configVersion: config.configVersion,
    reason: missingFields.length > 0 ? 'INVALID_ECONOMY_CONFIG' : null,
    missingFields,
  };
}

export interface EconomySimulationInput {
  dailyActiveSignedInUsers: number;
  avgQualifyingSessionsPerUser: number;
  avgMilestoneCoinsPerUserPerDay: number;
  avgReviveSpendRatePerUserPerDay: number;
  config?: CoinEconomyConfigBundle;
}

export interface EconomySimulationProjection {
  configVersion: string;
  approvalStatus: CoinEconomyConfigBundle['approvalStatus'];
  dailyActiveSignedInUsers: number;
  estimatedDailyRetentionCoinsPerUser: number;
  estimatedDailyCombinedCoinsPerUser: number;
  estimatedTotalDailyCoinsIssued: number;
  estimatedTotalDailyCoinsSunkRevives: number;
  estimatedNetDailyCoinLiability: number;
  perUserDailyCap: number;
  maxWorstCaseDailyIssuanceLiability: number;
}

/**
 * DEV-076: Deterministic daily economy issuance & liability simulator for planning reviews.
 */
export function simulateDailyCoinEconomy(
  input: EconomySimulationInput
): EconomySimulationProjection {
  const cfg = input.config ?? ACTIVE_COIN_ECONOMY_CONFIG;
  const rp = cfg.retentionPolicy;
  const dau = Math.max(0, Math.round(input.dailyActiveSignedInUsers));
  const sessions = Math.max(0, input.avgQualifyingSessionsPerUser);
  const uncappedRetention =
    Math.min(sessions, rp.dailyRetentionRewardCountCap) * rp.coinsPerQualifyingSession;
  const retentionPerUser = Math.min(uncappedRetention, rp.dailyRetentionCoinCap);
  const milestonePerUser = Math.max(0, input.avgMilestoneCoinsPerUserPerDay);
  const combinedPerUser = Math.min(
    retentionPerUser + milestonePerUser,
    rp.combinedDailyCoinIssuanceCap
  );
  const totalIssued = Math.round(dau * combinedPerUser);
  const totalSunk = Math.round(
    dau * Math.max(0, input.avgReviveSpendRatePerUserPerDay) * cfg.reviveCostCoins
  );

  return {
    configVersion: cfg.configVersion,
    approvalStatus: cfg.approvalStatus,
    dailyActiveSignedInUsers: dau,
    estimatedDailyRetentionCoinsPerUser: Math.round(retentionPerUser * 100) / 100,
    estimatedDailyCombinedCoinsPerUser: Math.round(combinedPerUser * 100) / 100,
    estimatedTotalDailyCoinsIssued: totalIssued,
    estimatedTotalDailyCoinsSunkRevives: totalSunk,
    estimatedNetDailyCoinLiability: Math.max(0, totalIssued - totalSunk),
    perUserDailyCap: rp.combinedDailyCoinIssuanceCap,
    maxWorstCaseDailyIssuanceLiability: dau * rp.combinedDailyCoinIssuanceCap,
  };
}
