/**
 * Blocato® Arcade — Versioned v2.7 Gameplay Ruleset Configuration
 * (REQ-2701..2704, FE-039..042, COMP-001..007, TECH-004, PO-017..020)
 *
 * Centralizes all v2.7 feature enablement, deterministic Rescue Brick rules,
 * equal-opportunity mid-game boost limits/cooldowns, additive consecutive-clear
 * bonus schedules, 3D row-collapse visual tuning targets, and explicit
 * free-to-play competitive parity guarantees.
 */

import type { GameMode } from '../types/tetris';

export type BoostType = 'slow_gravity' | 'stack_shield' | 'gap_repair' | 'time_freeze';

export interface RulesetVersionStamp {
  rulesetVersion: string;
  scoringConfigVersion: string;
  boostConfigVersion: string;
  rescueBrickConfigVersion: string;
}

export const V27_RULESET_VERSIONS: Readonly<RulesetVersionStamp> = Object.freeze({
  rulesetVersion: 'v2.7.0',
  scoringConfigVersion: 'v2.7.0-streak-bonus',
  boostConfigVersion: 'v2.7.0-boosts',
  rescueBrickConfigVersion: 'v2.7.0-rescue-1x1',
});

export interface ConsecutiveClearBonusSchedule {
  /** Bonus awarded on 2nd consecutive clear (index 0), 3rd (index 1), 4th (index 2), 5th (index 3) */
  tiersFromSecond: readonly number[];
  /** Additive bonus awarded for 6th and each subsequent consecutive clear */
  subsequentBonus: number;
}

export interface ConsecutiveClearScoringConfig {
  version: string;
  enabled: boolean;
  /** FE-042.1: Base scoring values/multipliers remain 100% untouched */
  preservesBaseScoring: true;
  /** FE-042.3 / PO-019: Quad and Triple streaks are tracked separately */
  separateQuadAndTripleStreaks: true;
  /** FE-042.5 / OPEN-006: 0-line placement neither increments nor resets active clear-to-clear streak */
  noClearResetsStreak: false;
  /** FE-042.4: Different qualifying clear type or non-qualifying clear (Single/Double) resets active streak */
  differentOrNonQualifyingClearResetsStreak: true;
  quadSchedule: Readonly<ConsecutiveClearBonusSchedule>;
  tripleSchedule: Readonly<ConsecutiveClearBonusSchedule>;
}

export const V27_CONSECUTIVE_CLEAR_BONUS_CONFIG: Readonly<ConsecutiveClearScoringConfig> =
  Object.freeze({
    version: V27_RULESET_VERSIONS.scoringConfigVersion,
    enabled: true,
    preservesBaseScoring: true,
    separateQuadAndTripleStreaks: true,
    noClearResetsStreak: false,
    differentOrNonQualifyingClearResetsStreak: true,
    // FE-042.6: 2nd +500, 3rd +1,200, 4th +2,000, 5th +3,000, 6th+ +1,000 each
    quadSchedule: Object.freeze({
      tiersFromSecond: Object.freeze([500, 1200, 2000, 3000]),
      subsequentBonus: 1000,
    }),
    // FE-042.7: 2nd +300, 3rd +750, 4th +1,250, 5th +2,000, 6th+ +600 each
    tripleSchedule: Object.freeze({
      tiersFromSecond: Object.freeze([300, 750, 1250, 2000]),
      subsequentBonus: 600,
    }),
  });

export interface BoostDefinition {
  id: BoostType;
  label: string;
  shortLabel: string;
  shortcutKey: '1' | '2' | '3' | '4';
  description: string;
  enabled: boolean;
  /** Maximum player-triggered activations per session (identical for all players) */
  maxUsesPerSession: number;
  /** Effect duration in ms (0 for instantaneous tactical effects) */
  durationMs: number;
  /** Cooldown in ms between consecutive activations of this boost */
  cooldownMs: number;
  /** Minimum elapsed ms into session before activation window opens */
  minActivationElapsedMs: number;
  /** Gravity multiplier when active (e.g. 0.5 for slow_gravity, 0 for time_freeze, 1 otherwise) */
  gravitySpeedFactor: number;
  /** For stack_shield: number of topmost occupied visible rows deterministically cleared (0 pts) */
  clearTopOccupiedRows?: number;
  /** For stack_shield: minimum occupied visible stack height (out of 20) required to trigger */
  minDangerStackHeight?: number;
  /** Whether this boost is mutually exclusive with milestone slow-motion & other gravity modifiers */
  exclusiveGravityModifier: boolean;
}

export const V27_BOOST_CATALOGUE: Readonly<Record<BoostType, Readonly<BoostDefinition>>> =
  Object.freeze({
    slow_gravity: Object.freeze({
      id: 'slow_gravity',
      label: 'Slow Gravity',
      shortLabel: 'Slow',
      shortcutKey: '1',
      description: 'Halves piece drop speed for 8s without slowing real-time mode clocks.',
      enabled: true,
      maxUsesPerSession: 2,
      durationMs: 8_000,
      cooldownMs: 30_000,
      minActivationElapsedMs: 0,
      gravitySpeedFactor: 0.5,
      exclusiveGravityModifier: true,
    }),
    stack_shield: Object.freeze({
      id: 'stack_shield',
      label: 'Stack Shield',
      shortLabel: 'Shield',
      shortcutKey: '2',
      description:
        'Emergency recovery when stack enters the danger zone: clears top 3 occupied rows (0 bonus points).',
      enabled: true,
      maxUsesPerSession: 1,
      durationMs: 0,
      cooldownMs: 45_000,
      minActivationElapsedMs: 0,
      gravitySpeedFactor: 1,
      clearTopOccupiedRows: 3,
      minDangerStackHeight: 10,
      exclusiveGravityModifier: false,
    }),
    gap_repair: Object.freeze({
      id: 'gap_repair',
      label: 'Gap Repair',
      shortLabel: 'Rescue',
      shortcutKey: '3',
      description: 'Deploys a 1x1 Magical Rescue Brick to patch a single-cell construction gap.',
      enabled: true,
      maxUsesPerSession: 2,
      durationMs: 0,
      cooldownMs: 35_000,
      minActivationElapsedMs: 0,
      gravitySpeedFactor: 1,
      exclusiveGravityModifier: false,
    }),
    time_freeze: Object.freeze({
      id: 'time_freeze',
      label: 'Time Freeze',
      shortLabel: 'Freeze',
      shortcutKey: '4',
      description: 'Pauses piece gravity for 4s while real-time Sprint/Ultra clocks continue honestly.',
      enabled: true,
      maxUsesPerSession: 1,
      durationMs: 4_000,
      cooldownMs: 45_000,
      minActivationElapsedMs: 0,
      gravitySpeedFactor: 0,
      exclusiveGravityModifier: true,
    }),
  });

export const V27_BOOST_ORDER: readonly BoostType[] = Object.freeze([
  'slow_gravity',
  'stack_shield',
  'gap_repair',
  'time_freeze',
]);

export interface RescueBrickRulesConfig {
  version: string;
  enabled: boolean;
  /** OPEN-001: 1x1 precision falling repair brick */
  shape: '1x1';
  canHold: false;
  canRotate: false;
  /** FE-040.6: Appearance or receipt awards strictly 0 points */
  spawnPointsAwarded: 0;
  /** Maximum deterministic server-seeded milestone Rescue Bricks granted per session */
  seededMilestoneGrants: number;
  /** Piece-index windows used with the session seed to deterministically pick milestone grants */
  milestoneWindows: readonly (readonly [number, number])[];
  /** Hard total Rescue Brick cap per session (seeded milestones + gap_repair boost uses) */
  maxRescueBricksPerSession: number;
  /** Modes eligible for equal-opportunity Rescue Bricks (PO-017) */
  eligibleModes: readonly GameMode[];
}

export const V27_RESCUE_BRICK_CONFIG: Readonly<RescueBrickRulesConfig> = Object.freeze({
  version: V27_RULESET_VERSIONS.rescueBrickConfigVersion,
  enabled: true,
  shape: '1x1',
  canHold: false,
  canRotate: false,
  spawnPointsAwarded: 0,
  seededMilestoneGrants: 2,
  milestoneWindows: Object.freeze([
    Object.freeze([14, 20] as const),
    Object.freeze([36, 44] as const),
  ]),
  maxRescueBricksPerSession: 4,
  eligibleModes: Object.freeze(['marathon', 'sprint', 'ultra', 'zen'] as const),
});

export interface RowCollapseVisualConfig {
  /** FE-039.9 tuning target: 450–650 ms row detachment phase before surviving stack settles */
  collapsePhaseMs: number;
  /** FE-039.9 tuning target: 180–300 ms board settling phase after cleared row removal */
  settlePhaseMs: number;
  /** FE-039.10 reduced-motion shortened clean fade duration */
  reducedMotionCollapseMs: number;
  /** Base left-to-right column stagger interval in ms */
  baseColumnStaggerMs: number;
  /** Maximum subtle irregular per-brick delay variation in ms */
  maxJitterMs: number;
  /** Individual brick off-screen fall tail duration target in ms (runs independently after stack settles) */
  brickFallDurationMs: number;
  /** Forward Z pop-out range toward viewer (px) when a 3D cube detaches from the board plane */
  minPopZPx: number;
  maxPopZPx: number;
  /** Maximum concurrent falling 3D cubes kept in the viewport overlay for 60fps mobile stability */
  maxConcurrent3DCubes: number;
  /** OPEN-007 / FE-039.8: Stable repeatable multi-row ordering */
  multiRowOrdering: 'bottom_to_top';
  /** Delay offset between simultaneous cleared rows in ms */
  multiRowOffsetMs: number;
  /** FE-039.5 / AT-039-004: Strictly zero unwanted decorative effects */
  allowGlow: false;
  allowExplosion: false;
  allowParticles: false;
  allowEnergyBeams: false;
  allowScreenFlash: false;
}

export const V27_ROW_COLLAPSE_VISUAL_CONFIG: Readonly<RowCollapseVisualConfig> = Object.freeze({
  collapsePhaseMs: 460,
  settlePhaseMs: 220,
  reducedMotionCollapseMs: 160,
  baseColumnStaggerMs: 26,
  maxJitterMs: 16,
  brickFallDurationMs: 880,
  minPopZPx: 54,
  maxPopZPx: 118,
  maxConcurrent3DCubes: 60,
  multiRowOrdering: 'bottom_to_top',
  multiRowOffsetMs: 46,
  allowGlow: false,
  allowExplosion: false,
  allowParticles: false,
  allowEnergyBeams: false,
  allowScreenFlash: false,
});

/**
 * REQ-2704 / FE-041.7 / COMP-005: Immutable Free-to-Play Competitive Parity Policy
 */
export const V27_FREE_TO_PLAY_PARITY_POLICY = Object.freeze({
  paidBoostsAllowed: false,
  paidRescueBricksAllowed: false,
  paidRefillsAllowed: false,
  accountTierBoostAdvantageAllowed: false,
  equalModeRulesetMandatory: true,
} as const);

/**
 * COMP-001..004: Mode-specific competitive ranking & tie-break specifications.
 */
export const V27_COMPETITIVE_MODE_METRICS = Object.freeze({
  marathon: Object.freeze({
    primaryMetric: 'verifiedScore',
    direction: 'desc',
    tieBreakers: Object.freeze(['lines_desc', 'createdAtMs_asc']),
  }),
  sprint: Object.freeze({
    primaryMetric: 'elapsedMs',
    direction: 'asc',
    requiresLines: 40,
    tieBreakers: Object.freeze(['verifiedScore_desc', 'createdAtMs_asc']),
  }),
  ultra: Object.freeze({
    primaryMetric: 'verifiedScore',
    direction: 'desc',
    fixedDurationMs: 120_000,
    tieBreakers: Object.freeze(['lines_desc', 'createdAtMs_asc']),
  }),
} as const);

/**
 * Returns the identical boost definition catalogue for any player in the given mode.
 * Player identity, account tier, or spend can never alter boost rules (COMP-005, AT-041-002).
 */
export function getModeBoostConfig(_mode: GameMode): Readonly<Record<BoostType, Readonly<BoostDefinition>>> {
  return V27_BOOST_CATALOGUE;
}
