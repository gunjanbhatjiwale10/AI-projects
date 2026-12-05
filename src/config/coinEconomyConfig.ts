/**
 * Blocato® Arcade - Free-to-Play Milestone Coin Economy Configuration (v1.6)
 *
 * Implements:
 * - FE-015: Free-to-play policy (no paid coins, subscriptions, ad-based coins, or pay-to-win)
 * - FE-016: Milestone-based coin earning only (no continuous arbitrary score-farming or purchases)
 * - FE-017: Milestone classification (one-time account vs repeatable gameplay), frequency, caps,
 *           reset timezone, and eligible modes
 * - FE-019: Explicit separation between Illustrative Milestone Catalogue (Section 5.1) and
 *           Approved Production Configuration (Section 10)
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

export interface CoinEconomyConfigBundle {
  readonly configVersion: string;
  readonly approvalStatus: 'illustrative_unapproved' | 'approved_production';
  readonly freeToPlayPolicy: FreeToPlayPolicy;
  /** Fixed centrally configured coin price for the single allowed revive (Section 5.2 / 10) */
  readonly reviveCostCoins: number;
  /** Maximum revives allowed per competitive session */
  readonly maxRevivesPerSession: number;
  /** Deterministic board recovery rule: top N occupied visible rows cleared with 0 score/line credit */
  readonly reviveClearTopOccupiedRows: number;
  /** Whether Zen mode is eligible for coin milestones (default false per Section 2 / 10) */
  readonly zenCoinEligible: boolean;
  /** Whether milestone coins verified during a run may fund that same run's revive */
  readonly allowSameRunMilestoneRevive: boolean;
  /** Default IANA timezone used to evaluate daily milestone reset boundaries */
  readonly defaultResetTimezone: string;
  readonly guestPolicy: {
    readonly canHoldWallet: false;
    readonly canEarnCoins: false;
    readonly canRevive: false;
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

/**
 * Approved production coin economy configuration slot (FE-019 / Section 10).
 * Remains `null` until explicit product sign-off sets final production values.
 */
export const APPROVED_PRODUCTION_COIN_ECONOMY: CoinEconomyConfigBundle | null = null;

/**
 * Illustrative baseline bundle used in development and staging until product approval.
 */
export const ILLUSTRATIVE_COIN_ECONOMY_BUNDLE: CoinEconomyConfigBundle = {
  configVersion: 'coin-economy-v1.6-illustrative',
  approvalStatus: 'illustrative_unapproved',
  freeToPlayPolicy: FREE_TO_PLAY_POLICY,
  reviveCostCoins: 50,
  maxRevivesPerSession: 1,
  reviveClearTopOccupiedRows: 4,
  zenCoinEligible: false,
  allowSameRunMilestoneRevive: true,
  defaultResetTimezone: 'UTC',
  guestPolicy: {
    canHoldWallet: false,
    canEarnCoins: false,
    canRevive: false,
    disclosureText:
      'Gold Coin milestones and ranked Revive require a signed-in account. Guests play up to 2 free local games without a client-only coin balance.',
  },
  milestones: ILLUSTRATIVE_MILESTONE_CATALOGUE,
};

/**
 * Resolves the active economy configuration: prefers approved production config when signed off,
 * otherwise falls back to the clearly marked illustrative configuration bundle.
 */
export const ACTIVE_COIN_ECONOMY_CONFIG: CoinEconomyConfigBundle =
  APPROVED_PRODUCTION_COIN_ECONOMY ?? ILLUSTRATIVE_COIN_ECONOMY_BUNDLE;
