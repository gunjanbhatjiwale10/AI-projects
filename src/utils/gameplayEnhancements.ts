/**
 * Blocato® Arcade - Pure Deterministic v1.4 Gameplay Helpers
 *
 * Isolated, unit-testable domain logic shared by client gameplay and server verification:
 * - FE-001: Score-milestone slow-motion trigger & gravity-only interval helper
 * - FE-002: Deterministic gold coin reward breakdown calculator
 * - FE-004: Hold swap state transition with spawn collision/top-out validation
 * - Section 16: Deterministic revive board recovery (clears top N occupied visible rows, zero score/line credit)
 */

import {
  COIN_ECONOMY_CONFIG,
  SLOW_MOTION_CONFIG,
  SLOW_MOTION_MAX_DURATION_MS,
  SLOW_MOTION_MIN_DURATION_MS,
} from '../config/gameplayConfig';
import type {
  CoinEconomyConfigBundle,
  CoinMilestoneDefinition,
} from '../config/coinEconomyConfig';
import type {
  ActivePiece,
  BoardMatrix,
  GameMode,
  TetrominoType,
} from '../types/tetris';
import {
  BOARD_COLS,
  BOARD_TOTAL_ROWS,
  BUFFER_ROWS,
  getSpawnPosition,
  isValidPosition,
} from './tetrisLogic';

// ============================================================================
// FE-001: Score-Milestone Slow-Motion Power-Up
// ============================================================================

export interface SlowMotionEvent {
  milestoneScore: number;
  triggeredAtElapsedMs: number;
  durationMs: number;
  gravitySpeedFactor: number;
}

export interface SlowMotionEvaluationResult {
  shouldActivate: boolean;
  milestoneScore: number | null;
  durationMs: number;
  gravitySpeedFactor: number;
  nextTriggeredMilestones: number[];
}

/**
 * Evaluates whether reaching `score` activates a slow-motion window.
 * Rules enforced:
 * - Mode must allow slow-motion (`SLOW_MOTION_CONFIG[mode].enabled`).
 * - Never stacks or extends an already-active effect (`activeUntilMs > nowMs`).
 * - Never exceeds `maxActivationsPerSession`.
 * - If a single large clear jumps over multiple thresholds, activates ONCE for the highest crossed milestone
 *   and marks all crossed thresholds consumed so they cannot chain-trigger back-to-back.
 */
export function evaluateSlowMotionMilestone(params: {
  mode: GameMode;
  score: number;
  triggeredMilestones: readonly number[];
  activationsCount: number;
  isCurrentlyActive: boolean;
}): SlowMotionEvaluationResult {
  const cfg = SLOW_MOTION_CONFIG[params.mode];
  if (!cfg || !cfg.enabled || cfg.milestones.length === 0) {
    return {
      shouldActivate: false,
      milestoneScore: null,
      durationMs: 0,
      gravitySpeedFactor: 1,
      nextTriggeredMilestones: [...params.triggeredMilestones],
    };
  }

  const clampedDurationMs = Math.max(
    SLOW_MOTION_MIN_DURATION_MS,
    Math.min(SLOW_MOTION_MAX_DURATION_MS, cfg.durationMs)
  );

  const triggeredSet = new Set(params.triggeredMilestones);
  const newlyCrossed = cfg.milestones.filter(
    (m) => params.score >= m && !triggeredSet.has(m)
  );

  if (newlyCrossed.length === 0) {
    return {
      shouldActivate: false,
      milestoneScore: null,
      durationMs: clampedDurationMs,
      gravitySpeedFactor: cfg.gravitySpeedFactor,
      nextTriggeredMilestones: [...params.triggeredMilestones],
    };
  }

  // Mark all crossed milestones consumed so they cannot stack or chain-fire later
  const nextTriggeredMilestones = Array.from(
    new Set([...params.triggeredMilestones, ...newlyCrossed])
  ).sort((a, b) => a - b);

  // Do not stack or extend an already active slow-motion window, and honor per-session limit
  if (
    params.isCurrentlyActive ||
    params.activationsCount >= cfg.maxActivationsPerSession
  ) {
    return {
      shouldActivate: false,
      milestoneScore: null,
      durationMs: clampedDurationMs,
      gravitySpeedFactor: cfg.gravitySpeedFactor,
      nextTriggeredMilestones,
    };
  }

  const triggeredMilestone = newlyCrossed[newlyCrossed.length - 1];
  return {
    shouldActivate: true,
    milestoneScore: triggeredMilestone,
    durationMs: clampedDurationMs,
    gravitySpeedFactor: cfg.gravitySpeedFactor,
    nextTriggeredMilestones,
  };
}

/**
 * Applies the slow-motion gravity slowdown factor to the piece drop interval ONLY.
 * Real-world clocks, Sprint completion time, Ultra 2-minute countdown, and lock timers are untouched.
 */
export function applySlowMotionToDropInterval(
  baseDropIntervalMs: number,
  isSlowMotionActive: boolean,
  gravitySpeedFactor: number
): number {
  if (!isSlowMotionActive) return baseDropIntervalMs;
  const safeFactor = Math.max(0.2, Math.min(1, gravitySpeedFactor));
  return Math.round(baseDropIntervalMs / safeFactor);
}

// ============================================================================
// FE-016 & FE-017: Milestone-Based Free-to-Play Coin Evaluator
// ============================================================================

export interface VerifiedRunMilestoneInput {
  mode: GameMode;
  verifiedScore: number;
  verifiedLines: number;
  completedGame: boolean;
  isSprint40Complete: boolean;
  isUltra2MComplete: boolean;
}

/**
 * Computes a deterministic YYYY-MM-DD calendar key in the configured IANA timezone
 * for daily repeatable milestone caps and resets (FE-017).
 */
export function formatDateKeyInTimezone(nowMs: number, timeZone = 'UTC'): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(nowMs));
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch {
    // Fallback cleanly to UTC if an unsupported timezone string is supplied
  }
  return new Date(nowMs).toISOString().slice(0, 10);
}

/**
 * Evaluates which predefined milestones from `config.milestones` are satisfied by a
 * server-replayed run. Client-submitted scores alone are never sufficient evidence (FE-016).
 */
export function evaluateVerifiedRunMilestones(
  input: VerifiedRunMilestoneInput,
  config: CoinEconomyConfigBundle = COIN_ECONOMY_CONFIG
): CoinMilestoneDefinition[] {
  if (!input.completedGame) {
    return [];
  }
  if (input.mode === 'zen' && !config.zenCoinEligible) {
    return [];
  }

  const safeLines = Math.max(0, Math.floor(input.verifiedLines || 0));

  return config.milestones.filter((milestone) => {
    if (!milestone.eligibleModes.includes(input.mode)) {
      return false;
    }

    switch (milestone.conditionType) {
      case 'first_completed_game':
        return input.completedGame;
      case 'min_lines_in_session':
        return safeLines >= (milestone.thresholdValue ?? 1);
      case 'sprint_40_complete':
        return input.mode === 'sprint' && input.isSprint40Complete && safeLines >= (milestone.thresholdValue ?? 40);
      case 'ultra_2m_complete':
        return input.mode === 'ultra' && input.isUltra2MComplete;
      default:
        return false;
    }
  });
}

// ============================================================================
// Section 16: Deterministic Revive Board Recovery
// ============================================================================

export interface ReviveBoardRecoveryResult {
  board: BoardMatrix;
  clearedRowIndices: number[];
  clearedRowCount: number;
  spawnClear: boolean;
}

/**
 * Deterministically recovers the matrix after a top-out revive (Section 16):
 * 1. Clears any cells lingering in the hidden buffer rows (0..BUFFER_ROWS-1).
 * 2. Identifies the highest occupied visible rows (rows BUFFER_ROWS..BOARD_TOTAL_ROWS-1)
 *    and clears up to `rowsToClear` occupied rows from the top of the stack, preserving lower rows.
 * 3. Grants ZERO score and ZERO line credit (this is purely a board-space recovery operation).
 * 4. Verifies that `nextPieceType` (if supplied) has a valid unobstructed spawn position; if the
 *    spawn zone is still blocked, clears any remaining overlapping occupied rows until spawn is clear.
 */
export function applyDeterministicReviveRecovery(
  board: BoardMatrix,
  nextPieceType?: TetrominoType,
  rowsToClear: number = COIN_ECONOMY_CONFIG.reviveClearTopOccupiedRows
): ReviveBoardRecoveryResult {
  const safeRowsToClear = Math.max(1, Math.min(10, Math.floor(rowsToClear)));
  const recovered: BoardMatrix = board.map((row) => [...row]);
  const clearedRowIndices: number[] = [];

  // 1. Always clear hidden buffer rows so no stuck fragments block the spawn ceiling
  for (let r = 0; r < BUFFER_ROWS; r++) {
    if (recovered[r].some((cell) => cell !== null)) {
      recovered[r] = Array(BOARD_COLS).fill(null);
      clearedRowIndices.push(r);
    }
  }

  // 2. Clear up to `safeRowsToClear` topmost occupied visible rows (preserving lower stack)
  let visibleCleared = 0;
  for (let r = BUFFER_ROWS; r < BOARD_TOTAL_ROWS && visibleCleared < safeRowsToClear; r++) {
    if (recovered[r].some((cell) => cell !== null)) {
      recovered[r] = Array(BOARD_COLS).fill(null);
      clearedRowIndices.push(r);
      visibleCleared++;
    }
  }

  // 3. Guarantee spawn clearance for the next active piece
  let spawnClear = true;
  if (nextPieceType) {
    const spawnPos = getSpawnPosition(nextPieceType);
    if (!isValidPosition(recovered, nextPieceType, 0, spawnPos)) {
      // Clear rows overlapping the spawn footprint deterministically
      for (let r = Math.max(0, spawnPos.y); r < Math.min(BOARD_TOTAL_ROWS, spawnPos.y + 4); r++) {
        if (recovered[r].some((cell) => cell !== null)) {
          recovered[r] = Array(BOARD_COLS).fill(null);
          if (!clearedRowIndices.includes(r)) {
            clearedRowIndices.push(r);
          }
        }
      }
      spawnClear = isValidPosition(recovered, nextPieceType, 0, spawnPos);
    }
  }

  return {
    board: recovered,
    clearedRowIndices,
    clearedRowCount: clearedRowIndices.length,
    spawnClear,
  };
}

// ============================================================================
// FE-004: Hold Mechanic Pure State Transition
// ============================================================================

export interface HoldTransitionInput {
  board: BoardMatrix;
  activePiece: ActivePiece | null;
  holdPiece: TetrominoType | null;
  canHold: boolean;
  nextQueue: TetrominoType[];
  pullNextPiece: () => TetrominoType;
}

export type HoldTransitionResult =
  | {
      outcome: 'ignored';
      reason: 'NO_ACTIVE_PIECE' | 'HOLD_ALREADY_USED_FOR_PIECE';
    }
  | {
      outcome: 'swapped';
      newActivePiece: ActivePiece;
      newHoldPiece: TetrominoType;
      canHold: false;
      nextQueue: TetrominoType[];
    }
  | {
      outcome: 'top_out';
      blockedPieceType: TetrominoType;
      newHoldPiece: TetrominoType;
      nextQueue: TetrominoType[];
    };

/**
 * Executes a single Hold operation according to FE-004 rules:
 * - Enforces one Hold per active falling piece (`canHold`).
 * - First-time hold stores active type and spawns the head of `nextQueue` (replenishing via `pullNextPiece`).
 * - Occupied hold swaps active and held pieces without mutating `nextQueue`.
 * - Resets rotation to 0 and position to `SPAWN_POSITION[targetType]`.
 * - Validates spawn collision on BOTH empty-hold and occupied-swap transitions, returning `top_out` if blocked.
 */
export function executeHoldTransition(input: HoldTransitionInput): HoldTransitionResult {
  if (!input.activePiece) {
    return { outcome: 'ignored', reason: 'NO_ACTIVE_PIECE' };
  }
  if (!input.canHold) {
    return { outcome: 'ignored', reason: 'HOLD_ALREADY_USED_FOR_PIECE' };
  }

  const currentType = input.activePiece.type;

  if (input.holdPiece === null) {
    const queueCopy = [...input.nextQueue];
    const nextType = queueCopy.shift() ?? input.pullNextPiece();
    queueCopy.push(input.pullNextPiece());
    const spawnPos = getSpawnPosition(nextType);

    if (!isValidPosition(input.board, nextType, 0, spawnPos)) {
      return {
        outcome: 'top_out',
        blockedPieceType: nextType,
        newHoldPiece: currentType,
        nextQueue: queueCopy,
      };
    }

    return {
      outcome: 'swapped',
      newActivePiece: {
        type: nextType,
        rotation: 0,
        position: spawnPos,
      },
      newHoldPiece: currentType,
      canHold: false,
      nextQueue: queueCopy,
    };
  }

  const swappedType = input.holdPiece;
  const spawnPos = getSpawnPosition(swappedType);

  if (!isValidPosition(input.board, swappedType, 0, spawnPos)) {
    return {
      outcome: 'top_out',
      blockedPieceType: swappedType,
      newHoldPiece: currentType,
      nextQueue: [...input.nextQueue],
    };
  }

  return {
    outcome: 'swapped',
    newActivePiece: {
      type: swappedType,
      rotation: 0,
      position: spawnPos,
    },
    newHoldPiece: currentType,
    canHold: false,
    nextQueue: [...input.nextQueue],
  };
}
