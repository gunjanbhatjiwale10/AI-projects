/**
 * Blocato® Arcade - Centralized Gameplay Enhancement Configuration (v1.4)
 *
 * Covers:
 * - FE-001: Score-milestone slow-motion power-up configuration (5–10s configurable window)
 * - FE-002 & Section 16: Gold coin wallet reward table, fixed revive cost, and guest policy
 * - FE-006: Explicit, distinct game-mode rules visible before play
 *
 * Configuration Governance Note (Section 20):
 * Numeric economy values (coin reward weights, fixed revive coin price, and slow-motion
 * score thresholds / default duration) are centralized here as tunable defaults pending
 * final product sign-off prior to public store release.
 */

import type { GameMode } from '../types/tetris';

export interface GameModeRuleDefinition {
  mode: GameMode;
  label: string;
  shortTag: string;
  objective: string;
  primaryMetric: 'score' | 'completion_time' | 'practice';
  primaryMetricLabel: string;
  endCondition: string;
  scoringRule: string;
  difficultyRule: string;
  rankedEligible: boolean;
  leaderboardPolicy: string;
  slowMotionEligible: boolean;
  reviveEligible: boolean;
  targetLines?: number;
  timeLimitMs?: number;
}

export const GAME_MODE_RULES: Record<GameMode, GameModeRuleDefinition> = {
  marathon: {
    mode: 'marathon',
    label: 'Marathon',
    shortTag: 'ENDURANCE',
    objective: 'Survive as long as possible and achieve the highest score.',
    primaryMetric: 'score',
    primaryMetricLabel: 'Highest Score',
    endCondition: 'Ends on top-out (when a new piece cannot spawn).',
    scoringRule: 'Approved line-wipe scoring (1L 1x, 2L 2x, 3L 3x, 4L 4x; zero drop points).',
    difficultyRule: 'Progressive gravity: level increases every 10 lines cleared.',
    rankedEligible: true,
    leaderboardPolicy: 'Ranked global leaderboard (server replay verified).',
    slowMotionEligible: true,
    reviveEligible: true,
  },
  sprint: {
    mode: 'sprint',
    label: 'Sprint 40L',
    shortTag: '40 LINES',
    objective: 'Clear 40 lines as fast as possible.',
    primaryMetric: 'completion_time',
    primaryMetricLabel: 'Fastest 40L Time',
    endCondition: 'Ends immediately on clearing 40 lines (victory) or on top-out.',
    scoringRule: 'Completion time is primary; approved line-wipe score is tie-breaker.',
    difficultyRule: 'Progressive level every 10 lines; real-time clock never slows.',
    rankedEligible: true,
    leaderboardPolicy: 'Ranked global leaderboard for 40-line completions.',
    slowMotionEligible: true,
    reviveEligible: true,
    targetLines: 40,
  },
  ultra: {
    mode: 'ultra',
    label: 'Ultra 2M',
    shortTag: '2 MINUTES',
    objective: 'Maximize score and line clears before the 2:00 clock expires.',
    primaryMetric: 'score',
    primaryMetricLabel: 'Highest 2M Score',
    endCondition: 'Ends exactly at 2:00 real-time expiry or on top-out.',
    scoringRule: 'Approved line-wipe scoring (1L–4L, combos, B2B, T-Spins).',
    difficultyRule: 'Progressive gravity; 2:00 countdown stays strictly real-time.',
    rankedEligible: true,
    leaderboardPolicy: 'Ranked global leaderboard (server replay verified).',
    slowMotionEligible: true,
    reviveEligible: true,
    timeLimitMs: 120_000,
  },
  zen: {
    mode: 'zen',
    label: 'Zen',
    shortTag: 'PRACTICE',
    objective: 'Relaxed, non-time-limited practice with steady gentle gravity.',
    primaryMetric: 'practice',
    primaryMetricLabel: 'Practice Session',
    endCondition: 'Ends only when you top out or exit to the menu.',
    scoringRule: 'Approved line-wipe scoring tracked locally for practice.',
    difficultyRule: 'Constant level 1 speed; no escalating gravity pressure.',
    rankedEligible: false,
    leaderboardPolicy: 'Unranked practice mode (excluded from official leaderboards).',
    slowMotionEligible: false,
    reviveEligible: false,
  },
};

export interface SlowMotionModeConfig {
  enabled: boolean;
  /** Score thresholds that trigger a non-stacking slow-motion window */
  milestones: readonly number[];
  /** Duration in milliseconds (must stay within 5,000–10,000 ms per FE-001) */
  durationMs: number;
  /** Gravity speed multiplier (e.g. 0.45 = piece falls at 45% normal speed -> ~2.22x interval) */
  gravitySpeedFactor: number;
  /** Maximum slow-motion activations permitted per session */
  maxActivationsPerSession: number;
}

export const SLOW_MOTION_MIN_DURATION_MS = 5_000;
export const SLOW_MOTION_MAX_DURATION_MS = 10_000;

export const SLOW_MOTION_CONFIG: Record<GameMode, SlowMotionModeConfig> = {
  marathon: {
    enabled: true,
    milestones: [1500, 4000, 8000, 15000, 25000, 40000],
    durationMs: 7_000,
    gravitySpeedFactor: 0.45,
    maxActivationsPerSession: 6,
  },
  sprint: {
    enabled: true,
    milestones: [1200, 3000, 6000],
    durationMs: 6_000,
    gravitySpeedFactor: 0.45,
    maxActivationsPerSession: 3,
  },
  ultra: {
    enabled: true,
    milestones: [1500, 3500, 7000, 12000],
    durationMs: 6_000,
    gravitySpeedFactor: 0.45,
    maxActivationsPerSession: 4,
  },
  zen: {
    enabled: false,
    milestones: [],
    durationMs: 6_000,
    gravitySpeedFactor: 0.5,
    maxActivationsPerSession: 0,
  },
};

export interface CoinRewardRule {
  eligible: boolean;
  /** Base completion reward for finishing a run with at least 1 line or 100 score */
  baseCompletionCoins: number;
  /** Score points required per +1 bonus coin */
  scorePointsPerCoin: number;
  /** Lines cleared required per +1 bonus coin */
  linesPerCoin: number;
  /** Victory bonus (e.g. clearing Sprint 40L or completing full Ultra 2M) */
  victoryBonusCoins: number;
  /** Maximum coins awarded from a single session */
  maxSessionCoins: number;
}

export const COIN_ECONOMY_CONFIG = {
  /** Configuration version identifier recorded on wallet ledger entries */
  configVersion: 'coin-economy-v1.4-default',
  /** Fixed centrally configured price for the single allowed session revive (Section 16) */
  reviveCostCoins: 50,
  /** Maximum revives permitted per competitive session (Section 16) */
  maxRevivesPerSession: 1,
  /** Deterministic board recovery rule: clear up to top 4 occupied visible rows with zero score/line credit */
  reviveClearTopOccupiedRows: 4,
  /** Explicit policy for guest players (Section 16 & FE-002) */
  guestPolicy: {
    canHoldWallet: false,
    canEarnCoins: false,
    canRevive: false,
    disclosureText:
      'Gold Coin wallet and ranked Revive require a signed-in account. Guests play up to 2 local games without a client-only coin balance.',
  },
  rewardsByMode: {
    marathon: {
      eligible: true,
      baseCompletionCoins: 10,
      scorePointsPerCoin: 250,
      linesPerCoin: 2,
      victoryBonusCoins: 0,
      maxSessionCoins: 150,
    },
    sprint: {
      eligible: true,
      baseCompletionCoins: 10,
      scorePointsPerCoin: 300,
      linesPerCoin: 2,
      victoryBonusCoins: 25,
      maxSessionCoins: 120,
    },
    ultra: {
      eligible: true,
      baseCompletionCoins: 10,
      scorePointsPerCoin: 250,
      linesPerCoin: 2,
      victoryBonusCoins: 15,
      maxSessionCoins: 140,
    },
    zen: {
      eligible: false,
      baseCompletionCoins: 0,
      scorePointsPerCoin: 0,
      linesPerCoin: 0,
      victoryBonusCoins: 0,
      maxSessionCoins: 0,
    },
  } satisfies Record<GameMode, CoinRewardRule>,
} as const;
