/**
 * Blocato® Arcade — Pure Deterministic v2.7 Gameplay & Presentation Helpers
 * (REQ-2702..2704, FE-039..042, COMP-005..007, TECH-001..004)
 *
 * Strictly separates:
 * 1. Presentation-only 3D Left-to-Right Row Collapse choreography (`FE-039`) — never mutates board state.
 * 2. Deterministic server-seeded Magical Rescue Brick rules & `1x1` placement math (`FE-040`).
 * 3. Equal-opportunity Mid-Game Boost state machine & unified gravity modifier (`FE-041`, reuses FE-001 slow-mo).
 * 4. Additive Consecutive-Clear Scoring Bonus evaluator (`FE-042`, preserves base scoring 100%).
 */

import {
  V27_BOOST_CATALOGUE,
  V27_CONSECUTIVE_CLEAR_BONUS_CONFIG,
  V27_RESCUE_BRICK_CONFIG,
  V27_ROW_COLLAPSE_VISUAL_CONFIG,
  type BoostType,
  type ConsecutiveClearScoringConfig,
} from '../config/v27RulesetConfig';
import type {
  ActivePiece,
  BoardMatrix,
  GameMode,
  Point,
  TetrominoType,
} from '../types/tetris';
import {
  BOARD_COLS,
  BOARD_TOTAL_ROWS,
  BUFFER_ROWS,
} from './tetrisLogic';
import { applyDeterministicReviveRecovery } from './gameplayEnhancements';

// ============================================================================
// FE-042: Additive Consecutive-Clear Scoring Bonuses (Separate Quad & Triple)
// ============================================================================

export type ConsecutiveStreakType = 'quad' | 'triple' | null;

export interface ConsecutiveClearStreakState {
  quadStreak: number;
  tripleStreak: number;
  maxQuadStreak: number;
  maxTripleStreak: number;
  totalConsecutiveBonus: number;
}

export interface ConsecutiveClearBonusEvaluation {
  bonusAwarded: number;
  streakType: ConsecutiveStreakType;
  streakLength: number;
  nextState: ConsecutiveClearStreakState;
  label: string | null;
}

export function createInitialConsecutiveStreakState(): ConsecutiveClearStreakState {
  return {
    quadStreak: 0,
    tripleStreak: 0,
    maxQuadStreak: 0,
    maxTripleStreak: 0,
    totalConsecutiveBonus: 0,
  };
}

/**
 * Pure schedule lookup for a single consecutive clear event.
 * Never double-credits earlier tiers: streak=2 returns tier[0], streak=3 returns tier[1], etc.
 */
export function lookupConsecutiveStreakBonus(
  type: 'quad' | 'triple',
  streakLength: number,
  config: Readonly<ConsecutiveClearScoringConfig> = V27_CONSECUTIVE_CLEAR_BONUS_CONFIG
): number {
  if (!config.enabled || streakLength < 2) {
    return 0;
  }
  const schedule = type === 'quad' ? config.quadSchedule : config.tripleSchedule;
  const tierIdx = streakLength - 2;
  if (tierIdx < schedule.tiersFromSecond.length) {
    return schedule.tiersFromSecond[tierIdx];
  }
  return schedule.subsequentBonus;
}

/**
 * Evaluates the additive consecutive-clear bonus for a piece lock event.
 * - Base score (`calculateScore`) is NEVER modified here (FE-042.1).
 * - 0 lines cleared: awards 0 bonus and preserves active streak (FE-042.5 / OPEN-006).
 * - 4 lines cleared (Quad): increments `quadStreak`, resets `tripleStreak` to 0.
 * - 3 lines cleared (Triple): increments `tripleStreak`, resets `quadStreak` to 0.
 * - 1 or 2 lines cleared: resets both `quadStreak` and `tripleStreak` to 0 (FE-042.4).
 */
export function evaluateConsecutiveClearBonus(
  linesCleared: number,
  currentState: ConsecutiveClearStreakState,
  config: Readonly<ConsecutiveClearScoringConfig> = V27_CONSECUTIVE_CLEAR_BONUS_CONFIG
): ConsecutiveClearBonusEvaluation {
  // No-clear placement: neither increments nor resets clear-to-clear streak
  if (linesCleared <= 0) {
    return {
      bonusAwarded: 0,
      streakType:
        currentState.quadStreak > 0
          ? 'quad'
          : currentState.tripleStreak > 0
          ? 'triple'
          : null,
      streakLength: Math.max(currentState.quadStreak, currentState.tripleStreak),
      nextState: { ...currentState },
      label: null,
    };
  }

  if (linesCleared === 4) {
    const nextQuadStreak = currentState.quadStreak + 1;
    const bonusAwarded = lookupConsecutiveStreakBonus('quad', nextQuadStreak, config);
    return {
      bonusAwarded,
      streakType: 'quad',
      streakLength: nextQuadStreak,
      nextState: {
        quadStreak: nextQuadStreak,
        tripleStreak: 0,
        maxQuadStreak: Math.max(currentState.maxQuadStreak, nextQuadStreak),
        maxTripleStreak: currentState.maxTripleStreak,
        totalConsecutiveBonus: currentState.totalConsecutiveBonus + bonusAwarded,
      },
      label: bonusAwarded > 0 ? `QUAD STREAK x${nextQuadStreak}` : null,
    };
  }

  if (linesCleared === 3) {
    const nextTripleStreak = currentState.tripleStreak + 1;
    const bonusAwarded = lookupConsecutiveStreakBonus('triple', nextTripleStreak, config);
    return {
      bonusAwarded,
      streakType: 'triple',
      streakLength: nextTripleStreak,
      nextState: {
        quadStreak: 0,
        tripleStreak: nextTripleStreak,
        maxQuadStreak: currentState.maxQuadStreak,
        maxTripleStreak: Math.max(currentState.maxTripleStreak, nextTripleStreak),
        totalConsecutiveBonus: currentState.totalConsecutiveBonus + bonusAwarded,
      },
      label: bonusAwarded > 0 ? `TRIPLE STREAK x${nextTripleStreak}` : null,
    };
  }

  // Non-qualifying clear (Single or Double) resets any active Quad/Triple streak
  return {
    bonusAwarded: 0,
    streakType: null,
    streakLength: 0,
    nextState: {
      quadStreak: 0,
      tripleStreak: 0,
      maxQuadStreak: currentState.maxQuadStreak,
      maxTripleStreak: currentState.maxTripleStreak,
      totalConsecutiveBonus: currentState.totalConsecutiveBonus,
    },
    label: null,
  };
}

// ============================================================================
// FE-039: Presentation-Only 3D Left-to-Right Row Collapse Choreography
// ============================================================================

export interface CubeFaceColors {
  front: string;
  back: string;
  top: string;
  bottom: string;
  left: string;
  right: string;
}

export interface FallingCubePose {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  exitedScreen: boolean;
}

export interface RowCollapseBrickSpec {
  id: string;
  boardRow: number;
  visibleRow: number;
  col: number;
  pieceType: TetrominoType;
  /** Detachment start delay in ms (progressive left-to-right + subtle irregular jitter) */
  delayMs: number;
  /** Off-screen tumble/fall nominal duration in ms */
  durationMs: number;
  /** Reference horizontal drift px (compat + summary) */
  translateX: number;
  /** Reference downward fall px (compat + summary) */
  translateY: number;
  /** Reference 3D X-axis tilt degrees */
  rotateX: number;
  /** Reference 3D Y-axis spin degrees */
  rotateY: number;
  /** Reference 3D Z-axis tumble degrees */
  rotateZ: number;
  /** Visual row cascade order (0 = first row to fracture) */
  rowOrderIndex: number;
  /** Forward Z-axis pop distance toward viewer (px) on detachment */
  popZ: number;
  /** Time (ms) to reach initial Z pop-out peak */
  popPeakMs: number;
  /** Horizontal drift velocity (px/s) while tumbling off-screen */
  vx: number;
  /** Initial upward micro-kick vertical velocity (px/s, negative = slight pop up before gravity) */
  vy0: number;
  /** Per-brick gravity multiplier applied to viewport-scaled downward acceleration */
  gravityFactor: number;
  /** Continuous 3D angular velocity around X-axis (deg/s, forward tumble) */
  spinX: number;
  /** Continuous 3D angular velocity around Y-axis (deg/s, yaw showing shaded sides) */
  spinY: number;
  /** Continuous 3D angular velocity around Z-axis (deg/s, roll) */
  spinZ: number;
}

export interface RowCollapsePlan {
  clearedRowsOrdered: number[];
  bricks: RowCollapseBrickSpec[];
  /** Hold window while the left-to-right fracture detaches from the board plane before stack settle */
  collapsePhaseMs: number;
  /** Smooth post-collapse downward settle duration for surviving bricks above */
  settlePhaseMs: number;
  reducedMotion: boolean;
  /** True when detached bricks launch as 6-sided 3D cubes falling off the bottom of the screen */
  offScreen3DEnabled: boolean;
  /** AT-039-004: Explicit presentation flags verifying zero glow/particles/explosion/flash */
  effects: {
    glow: false;
    explosion: false;
    particles: false;
    energyBeams: false;
    screenFlash: false;
  };
}

/**
 * Parses a hex (`#rgb` / `#rrggbb`) or `rgb(...)` color into `[r, g, b]` 0..255.
 */
function parseColorToRgb(color: string): [number, number, number] {
  const trimmed = color.trim();
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (hexMatch) {
    const raw = hexMatch[1];
    if (raw.length === 3) {
      return [
        parseInt(raw[0] + raw[0], 16),
        parseInt(raw[1] + raw[1], 16),
        parseInt(raw[2] + raw[2], 16),
      ];
    }
    return [
      parseInt(raw.slice(0, 2), 16),
      parseInt(raw.slice(2, 4), 16),
      parseInt(raw.slice(4, 6), 16),
    ];
  }

  const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(trimmed);
  if (rgbMatch) {
    return [
      Math.max(0, Math.min(255, Number(rgbMatch[1]))),
      Math.max(0, Math.min(255, Number(rgbMatch[2]))),
      Math.max(0, Math.min(255, Number(rgbMatch[3]))),
    ];
  }

  // Safe neutral fallback if an exotic CSS color is supplied
  return [56, 189, 248];
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${clampByte(r).toString(16).padStart(2, '0')}${clampByte(g)
    .toString(16)
    .padStart(2, '0')}${clampByte(b).toString(16).padStart(2, '0')}`;
}

function shadeRgb([r, g, b]: [number, number, number], delta: number): string {
  if (delta >= 0) {
    return rgbToHex(
      r + (255 - r) * delta,
      g + (255 - g) * delta,
      b + (255 - b) * delta
    );
  }
  const factor = 1 + delta;
  return rgbToHex(r * factor, g * factor, b * factor);
}

/**
 * Generates six directional luminance-calibrated face colors for a true 6-sided 3D cube
 * from the active theme's original piece color (FE-039.3).
 */
export function compute3DCubeFaceColors(primaryColor: string): CubeFaceColors {
  const rgb = parseColorToRgb(primaryColor);
  return {
    front: rgbToHex(rgb[0], rgb[1], rgb[2]),
    top: shadeRgb(rgb, 0.24),
    left: shadeRgb(rgb, -0.14),
    right: shadeRgb(rgb, -0.28),
    bottom: shadeRgb(rgb, -0.42),
    back: shadeRgb(rgb, -0.22),
  };
}

/**
 * Evaluates a falling 6-sided 3D cube's world-space transform at `elapsedSinceDetachMs`.
 * - Pops forward toward the viewer (`+Z`) so 3D depth & shaded sides are immediately legible.
 * - Accelerates cleanly under viewport-scaled gravity past the bottom edge of the screen.
 * - Pure deterministic presentation math; zero rigid-body engine overhead (FE-039.10).
 */
export function evaluateFallingCubePose(
  spec: RowCollapseBrickSpec,
  elapsedSinceDetachMs: number,
  viewportHeight: number,
  originY: number,
  cellHeight: number
): FallingCubePose {
  const clampedMs = Math.max(0, elapsedSinceDetachMs);
  const t = clampedMs / 1000;
  const safeViewportH = Math.max(360, viewportHeight);
  const g = Math.max(1950, safeViewportH * 2.65) * spec.gravityFactor;

  const x = spec.vx * t;
  const y = spec.vy0 * t + 0.5 * g * t * t;

  let z = 0;
  if (spec.popZ > 0) {
    const peakMs = Math.max(60, spec.popPeakMs);
    if (clampedMs <= peakMs) {
      const u = clampedMs / peakMs;
      // Snappy ease-out pop forward toward viewer
      z = spec.popZ * (1 - (1 - u) * (1 - u));
    } else {
      const afterPeakSec = (clampedMs - peakMs) / 1000;
      // Continue gently drifting toward viewer as it plunges off the bottom edge, clamped safely below camera plane
      z = Math.min(340, spec.popZ + afterPeakSec * 82);
    }
  }

  const rx = spec.spinX * t;
  const ry = spec.spinY * t;
  const rz = spec.spinZ * t;

  const exitThresholdY = safeViewportH + Math.max(96, cellHeight * 2.6);
  const exitedScreen = originY + y > exitThresholdY;

  return { x, y, z, rx, ry, rz, exitedScreen };
}

/**
 * Pure deterministic visual hash (TECH-002: visual variation ONLY, never touches game RNG/seed).
 */
function visualHash01(row: number, col: number, salt: number): number {
  let h = (row * 374761393 + col * 668265263 + salt * 2147483647) >>> 0;
  h = ((h ^ (h >>> 13)) * 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return (h % 1000) / 1000;
}

/**
 * Builds a presentation-only 3D Left-to-Right Row Collapse plan from a snapshot of the board
 * and the engine-confirmed cleared row indices (FE-039.1..039.11, TECH-001).
 *
 * Guarantees:
 * - Does NOT mutate `boardSnapshot`.
 * - ONLY includes bricks belonging to `clearedRows` (FE-039.4).
 * - Progressive left-to-right detachment (`col 0..9`) with subtle irregular jitter so multiple
 *   bricks tumble concurrently (NOT simultaneous burst, NOT strict serial one-by-one queue).
 * - Detached bricks pop forward toward the viewer (`popZ > 0`), tumble across 3 axes, and carry
 *   ballistic velocities sufficient to fall completely outside the bottom edge of the screen.
 * - Multi-row clears use stable `bottom_to_top` ordering so lower rows detach first cleanly.
 * - Reduced-motion mode uses a simplified fade with zero 3D rotation or off-screen motion.
 * - Zero glow, explosions, particles, beams, or screen flashes.
 */
export function buildRowCollapsePlan(
  boardSnapshot: BoardMatrix,
  clearedRows: readonly number[],
  options?: { reducedMotion?: boolean; visualSalt?: number }
): RowCollapsePlan {
  const cfg = V27_ROW_COLLAPSE_VISUAL_CONFIG;
  const reducedMotion = Boolean(options?.reducedMotion);
  const salt = options?.visualSalt ?? 17;

  // OPEN-007 / FE-039.8: Stable, repeatable bottom-to-top ordering for multi-row clears
  const clearedRowsOrdered = Array.from(new Set(clearedRows))
    .filter((r) => r >= BUFFER_ROWS && r < BOARD_TOTAL_ROWS)
    .sort((a, b) => b - a);

  const bricks: RowCollapseBrickSpec[] = [];

  clearedRowsOrdered.forEach((boardRow, rowOrderIndex) => {
    const visibleRow = boardRow - BUFFER_ROWS;
    const rowData = boardSnapshot[boardRow];
    if (!rowData) return;

    const rowOffsetMs = reducedMotion ? 0 : rowOrderIndex * cfg.multiRowOffsetMs;

    for (let col = 0; col < BOARD_COLS; col++) {
      const cellVal = rowData[col];
      if (!cellVal) continue;

      if (reducedMotion) {
        bricks.push({
          id: `${boardRow}-${col}`,
          boardRow,
          visibleRow,
          col,
          pieceType: cellVal,
          delayMs: col * 8,
          durationMs: cfg.reducedMotionCollapseMs,
          translateX: 0,
          translateY: 0,
          rotateX: 0,
          rotateY: 0,
          rotateZ: 0,
          rowOrderIndex,
          popZ: 0,
          popPeakMs: 0,
          vx: 0,
          vy0: 0,
          gravityFactor: 0,
          spinX: 0,
          spinY: 0,
          spinZ: 0,
        });
        continue;
      }

      const hDelay = visualHash01(boardRow, col, salt + 1);
      const hRx = visualHash01(boardRow, col, salt + 2);
      const hRy = visualHash01(boardRow, col, salt + 3);
      const hRz = visualHash01(boardRow, col, salt + 4);
      const hTx = visualHash01(boardRow, col, salt + 5);
      const hPop = visualHash01(boardRow, col, salt + 6);
      const hGrav = visualHash01(boardRow, col, salt + 7);

      // Progressive left-to-right base delay + subtle irregular variation (keeps overall L->R fracture clear)
      const jitterMs = col === 0 ? 0 : Math.round(hDelay * cfg.maxJitterMs);
      const delayMs = rowOffsetMs + col * cfg.baseColumnStaggerMs + jitterMs;

      // Forward pop-out toward viewer (slightly deeper for lower rows so multi-row cascades layer cleanly)
      const popRange = cfg.maxPopZPx - cfg.minPopZPx;
      const popZ = Math.round(cfg.minPopZPx + hPop * popRange + (3 - Math.min(3, rowOrderIndex)) * 6);
      const popPeakMs = Math.round(115 + hPop * 50);

      // Gentle outward spread from board center + slight natural randomness so row visibly breaks apart
      const centerBias = (col - (BOARD_COLS - 1) / 2) * 14;
      const vx = Math.round(centerBias + (hTx - 0.5) * 90);
      // Slight upward micro-kick so cube pops loose before accelerating downward off-screen
      const vy0 = -Math.round(85 + hRx * 95);
      const gravityFactor = Number((0.94 + hGrav * 0.18).toFixed(3));

      // Continuous 3D tumble velocities (deg/s) — forward pitch + yaw + roll reveal all 6 shaded faces
      const spinX = Math.round(235 + hRx * 170);
      const spinY = Math.round((hRy >= 0.5 ? 1 : -1) * (95 + Math.abs(hRy - 0.5) * 260));
      const spinZ = Math.round((hRz - 0.5) * 260);

      const durationMs = cfg.brickFallDurationMs;
      const nominalSec = durationMs / 1000;

      bricks.push({
        id: `${boardRow}-${col}`,
        boardRow,
        visibleRow,
        col,
        pieceType: cellVal,
        delayMs,
        durationMs,
        translateX: Math.round(vx * nominalSec),
        translateY: Math.round(vy0 * nominalSec + 0.5 * 2200 * gravityFactor * nominalSec * nominalSec),
        rotateX: Math.round(spinX * nominalSec),
        rotateY: Math.round(spinY * nominalSec),
        rotateZ: Math.round(spinZ * nominalSec),
        rowOrderIndex,
        popZ,
        popPeakMs,
        vx,
        vy0,
        gravityFactor,
        spinX,
        spinY,
        spinZ,
      });
    }
  });

  // Decoupled pacing: board holds cleared rows only until the rightmost brick detaches clearly,
  // then surviving stack settles immediately while detached 3D cubes finish falling off-screen.
  const maxDelayMs = bricks.reduce((max, b) => Math.max(max, b.delayMs), 0);
  const detachHoldMs = maxDelayMs + 195;

  const collapsePhaseMs = reducedMotion
    ? cfg.reducedMotionCollapseMs
    : Math.max(cfg.collapsePhaseMs, Math.min(620, detachHoldMs));

  return {
    clearedRowsOrdered,
    bricks,
    collapsePhaseMs,
    settlePhaseMs: reducedMotion ? 0 : cfg.settlePhaseMs,
    reducedMotion,
    offScreen3DEnabled: !reducedMotion,
    effects: {
      glow: false,
      explosion: false,
      particles: false,
      energyBeams: false,
      screenFlash: false,
    },
  };
}

// ============================================================================
// FE-040: Deterministic Magical Rescue Bricks (1x1 Precision Repair Piece)
// ============================================================================

export const RESCUE_BRICK_SPAWN_POS: Readonly<Point> = Object.freeze({
  x: 4,
  y: BUFFER_ROWS,
});

export interface RescueBrickEvent {
  seq: number;
  placementSeq: number;
  source: 'seeded_milestone' | 'gap_repair_boost';
  milestoneStandardPieces?: number;
  x: number;
  y: number;
  elapsedMs: number;
}

/**
 * Deterministically computes the standard-piece milestones at which a session receives
 * free Magical Rescue Brick charges (FE-040.4, FE-040.5, AT-040-001, AT-040-002).
 * Driven strictly by `(seed, mode)` — NEVER player identity or spend.
 */
export function computeDeterministicRescueMilestones(
  seed: number,
  mode: GameMode
): number[] {
  if (!V27_RESCUE_BRICK_CONFIG.enabled || !V27_RESCUE_BRICK_CONFIG.eligibleModes.includes(mode)) {
    return [];
  }

  // Deterministic 32-bit mixing of seed + mode tag
  const modeSalt =
    mode === 'marathon' ? 0x13579bdf : mode === 'sprint' ? 0x2468ace0 : mode === 'ultra' ? 0x55aa33cc : 0x77119933;
  let state = ((seed >>> 0) ^ modeSalt) >>> 0;
  const nextRand = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const milestones: number[] = [];
  for (let i = 0; i < V27_RESCUE_BRICK_CONFIG.seededMilestoneGrants; i++) {
    const window = V27_RESCUE_BRICK_CONFIG.milestoneWindows[i];
    if (!window) break;
    const [minPieces, maxPieces] = window;
    const picked = minPieces + Math.floor(nextRand() * (maxPieces - minPieces + 1));
    milestones.push(picked);
  }
  return milestones;
}

export function isValidRescueBrickPosition(board: BoardMatrix, pos: Point): boolean {
  if (pos.x < 0 || pos.x >= BOARD_COLS || pos.y < 0 || pos.y >= BOARD_TOTAL_ROWS) {
    return false;
  }
  return board[pos.y][pos.x] === null;
}

export function getRescueBrickGhostPosition(board: BoardMatrix, pos: Point): Point {
  let y = pos.y;
  while (isValidRescueBrickPosition(board, { x: pos.x, y: y + 1 })) {
    y += 1;
  }
  return { x: pos.x, y };
}

export function lockRescueBrickToMatrix(board: BoardMatrix, pos: Point): BoardMatrix {
  const next = board.map((row) => [...row]);
  if (pos.y >= 0 && pos.y < BOARD_TOTAL_ROWS && pos.x >= 0 && pos.x < BOARD_COLS) {
    next[pos.y][pos.x] = 'O';
  }
  return next;
}

export function createRescueActivePiece(): ActivePiece {
  return {
    type: 'O',
    rotation: 0,
    position: { ...RESCUE_BRICK_SPAWN_POS },
    isRescueBrick: true,
  };
}

// ============================================================================
// FE-041: Mid-Game Boost System & Unified Gravity Modifier Controller
// ============================================================================

export interface BoostActivationEvent {
  seq: number;
  boostType: BoostType;
  activatedAtElapsedMs: number;
  atPlacementSeq: number;
  durationMs: number;
}

export interface BoostRuntimeSlot {
  usesRemaining: number;
  usesConsumed: number;
  cooldownRemainingMs: number;
  activeRemainingMs: number;
  lastActivatedElapsedMs: number | null;
}

export interface BoostSessionState {
  mode: GameMode;
  slots: Record<BoostType, BoostRuntimeSlot>;
  /** Deterministic seeded Rescue Brick milestones for this session */
  seededRescueMilestones: number[];
  /** Number of seeded milestone Rescue Bricks unlocked so far */
  seededRescueUnlocked: number;
  /** Number of seeded milestone Rescue Bricks already spent */
  seededRescueUsed: number;
  /** Total Rescue Bricks placed/spawned (seeded + gap_repair boost) */
  totalRescueBricksUsed: number;
  /** Transcript of verified boost activations */
  events: BoostActivationEvent[];
}

export interface BoostActivationAttemptResult {
  allowed: boolean;
  reasonCode:
    | 'OK'
    | 'BOOST_DISABLED'
    | 'NO_USES_REMAINING'
    | 'ON_COOLDOWN'
    | 'ACTIVATION_WINDOW_NOT_OPEN'
    | 'GRAVITY_MODIFIER_ALREADY_ACTIVE'
    | 'STACK_NOT_IN_DANGER_ZONE'
    | 'RESCUE_BRICK_CAP_REACHED'
    | 'RESCUE_BRICK_ALREADY_ACTIVE';
  nextState: BoostSessionState;
  event?: BoostActivationEvent;
  usedSeededRescueCharge?: boolean;
}

/**
 * Counts how many visible rows (measured from the bottom) currently hold locked blocks.
 */
export function getOccupiedVisibleStackHeight(board: BoardMatrix): number {
  for (let r = BUFFER_ROWS; r < BOARD_TOTAL_ROWS; r++) {
    if (board[r].some((cell) => cell !== null)) {
      return BOARD_TOTAL_ROWS - r;
    }
  }
  return 0;
}

export function hasStackDangerHeight(board: BoardMatrix): boolean {
  const minHeight = V27_BOOST_CATALOGUE.stack_shield.minDangerStackHeight ?? 10;
  return getOccupiedVisibleStackHeight(board) >= minHeight;
}

export function createInitialBoostSessionState(
  mode: GameMode,
  seed: number
): BoostSessionState {
  const makeSlot = (type: BoostType): BoostRuntimeSlot => ({
    usesRemaining: V27_BOOST_CATALOGUE[type].maxUsesPerSession,
    usesConsumed: 0,
    cooldownRemainingMs: 0,
    activeRemainingMs: 0,
    lastActivatedElapsedMs: null,
  });

  return {
    mode,
    slots: {
      slow_gravity: makeSlot('slow_gravity'),
      stack_shield: makeSlot('stack_shield'),
      gap_repair: makeSlot('gap_repair'),
      time_freeze: makeSlot('time_freeze'),
    },
    seededRescueMilestones: computeDeterministicRescueMilestones(seed, mode),
    seededRescueUnlocked: 0,
    seededRescueUsed: 0,
    totalRescueBricksUsed: 0,
    events: [],
  };
}

/**
 * Updates unlocked seeded Rescue Brick count when a standard piece locks.
 * Returns `{ nextState, newlyUnlockedCount }`.
 */
export function syncSeededRescueMilestones(
  state: BoostSessionState,
  standardPiecesLocked: number
): { nextState: BoostSessionState; newlyUnlockedCount: number } {
  const unlocked = state.seededRescueMilestones.filter(
    (m) => standardPiecesLocked >= m
  ).length;
  const newlyUnlockedCount = Math.max(0, unlocked - state.seededRescueUnlocked);
  if (newlyUnlockedCount === 0) {
    return { nextState: state, newlyUnlockedCount: 0 };
  }
  return {
    nextState: {
      ...state,
      seededRescueUnlocked: unlocked,
    },
    newlyUnlockedCount,
  };
}

export function getAvailableSeededRescueCharges(state: BoostSessionState): number {
  const remainingCap = Math.max(
    0,
    V27_RESCUE_BRICK_CONFIG.maxRescueBricksPerSession - state.totalRescueBricksUsed
  );
  const rawSeeded = Math.max(0, state.seededRescueUnlocked - state.seededRescueUsed);
  return Math.min(rawSeeded, remainingCap);
}

/**
 * Evaluates and applies a boost activation against all v2.7 rules:
 * - Equal limits, durations, cooldowns, activation windows (`FE-041.5`)
 * - Reuses existing FE-001 slow-motion cleanly without stacking/conflict (`FE-041.4`)
 * - Enforces Rescue Brick session cap & deterministic seeded charges (`FE-040.4`)
 */
export function activateBoostInState(params: {
  state: BoostSessionState;
  boostType: BoostType;
  elapsedMs: number;
  placementSeq: number;
  board: BoardMatrix;
  isMilestoneSlowMoActive: boolean;
  isRescueBrickCurrentlyActive: boolean;
}): BoostActivationAttemptResult {
  const { state, boostType, elapsedMs, placementSeq, board } = params;
  const def = V27_BOOST_CATALOGUE[boostType];
  if (!def || !def.enabled) {
    return { allowed: false, reasonCode: 'BOOST_DISABLED', nextState: state };
  }

  if (elapsedMs < def.minActivationElapsedMs) {
    return { allowed: false, reasonCode: 'ACTIVATION_WINDOW_NOT_OPEN', nextState: state };
  }

  const slot = state.slots[boostType];

  // Unified gravity modifier guard (FE-041.4): slow_gravity, time_freeze, and milestone slow-mo never stack
  if (def.exclusiveGravityModifier) {
    const anyGravityModifierActive =
      params.isMilestoneSlowMoActive ||
      state.slots.slow_gravity.activeRemainingMs > 0 ||
      state.slots.time_freeze.activeRemainingMs > 0;
    if (anyGravityModifierActive) {
      return {
        allowed: false,
        reasonCode: 'GRAVITY_MODIFIER_ALREADY_ACTIVE',
        nextState: state,
      };
    }
  }

  if (boostType === 'stack_shield') {
    if (!hasStackDangerHeight(board)) {
      return {
        allowed: false,
        reasonCode: 'STACK_NOT_IN_DANGER_ZONE',
        nextState: state,
      };
    }
  }

  if (boostType === 'gap_repair') {
    if (params.isRescueBrickCurrentlyActive) {
      return {
        allowed: false,
        reasonCode: 'RESCUE_BRICK_ALREADY_ACTIVE',
        nextState: state,
      };
    }
    if (state.totalRescueBricksUsed >= V27_RESCUE_BRICK_CONFIG.maxRescueBricksPerSession) {
      return {
        allowed: false,
        reasonCode: 'RESCUE_BRICK_CAP_REACHED',
        nextState: state,
      };
    }

    // Consume deterministic seeded Rescue charge first if one is ready (does not burn boost cooldown/use)
    const seededAvailable = getAvailableSeededRescueCharges(state);
    if (seededAvailable > 0) {
      const nextState: BoostSessionState = {
        ...state,
        seededRescueUsed: state.seededRescueUsed + 1,
        totalRescueBricksUsed: state.totalRescueBricksUsed + 1,
      };
      return {
        allowed: true,
        reasonCode: 'OK',
        nextState,
        usedSeededRescueCharge: true,
      };
    }
  }

  if (slot.usesRemaining <= 0) {
    return { allowed: false, reasonCode: 'NO_USES_REMAINING', nextState: state };
  }

  if (slot.cooldownRemainingMs > 0) {
    return { allowed: false, reasonCode: 'ON_COOLDOWN', nextState: state };
  }

  const event: BoostActivationEvent = {
    seq: state.events.length,
    boostType,
    activatedAtElapsedMs: Math.round(elapsedMs),
    atPlacementSeq: placementSeq,
    durationMs: def.durationMs,
  };

  const nextSlot: BoostRuntimeSlot = {
    usesRemaining: slot.usesRemaining - 1,
    usesConsumed: slot.usesConsumed + 1,
    cooldownRemainingMs: def.cooldownMs,
    activeRemainingMs: def.durationMs,
    lastActivatedElapsedMs: Math.round(elapsedMs),
  };

  const nextState: BoostSessionState = {
    ...state,
    slots: {
      ...state.slots,
      [boostType]: nextSlot,
    },
    totalRescueBricksUsed:
      boostType === 'gap_repair' ? state.totalRescueBricksUsed + 1 : state.totalRescueBricksUsed,
    events: [...state.events, event],
  };

  return {
    allowed: true,
    reasonCode: 'OK',
    nextState,
    event,
    usedSeededRescueCharge: false,
  };
}

/**
 * Advances active durations and cooldowns by `dtMs` in real time during active play.
 */
export function tickBoostSessionState(
  state: BoostSessionState,
  dtMs: number
): { nextState: BoostSessionState; expiredBoosts: BoostType[] } {
  const safeDt = Math.max(0, dtMs);
  const expiredBoosts: BoostType[] = [];
  let changed = false;

  const nextSlots = { ...state.slots };
  for (const key of Object.keys(nextSlots) as BoostType[]) {
    const slot = nextSlots[key];
    if (slot.activeRemainingMs > 0 || slot.cooldownRemainingMs > 0) {
      changed = true;
      const nextActive = Math.max(0, slot.activeRemainingMs - safeDt);
      const nextCooldown = Math.max(0, slot.cooldownRemainingMs - safeDt);
      if (slot.activeRemainingMs > 0 && nextActive === 0) {
        expiredBoosts.push(key);
      }
      nextSlots[key] = {
        ...slot,
        activeRemainingMs: nextActive,
        cooldownRemainingMs: nextCooldown,
      };
    }
  }

  if (!changed) {
    return { nextState: state, expiredBoosts };
  }

  return {
    nextState: {
      ...state,
      slots: nextSlots,
    },
    expiredBoosts,
  };
}

/**
 * Unified Gravity Modifier Resolver (FE-041.4):
 * Combines existing score-milestone slow-motion (`FE-001`), `slow_gravity` boost,
 * and `time_freeze` boost through a single non-stacking controller.
 */
export function resolveUnifiedGravityModifier(params: {
  baseDropIntervalMs: number;
  milestoneSlowMoRemainingMs: number;
  milestoneSlowMoFactor: number;
  boostState: BoostSessionState;
}): {
  effectiveDropIntervalMs: number | null; // null = gravity frozen (Time Freeze)
  activeEffect: 'time_freeze' | 'slow_gravity' | 'milestone_slow_mo' | 'normal';
  remainingMs: number;
} {
  if (params.boostState.slots.time_freeze.activeRemainingMs > 0) {
    return {
      effectiveDropIntervalMs: null,
      activeEffect: 'time_freeze',
      remainingMs: params.boostState.slots.time_freeze.activeRemainingMs,
    };
  }
  if (params.boostState.slots.slow_gravity.activeRemainingMs > 0) {
    const factor = V27_BOOST_CATALOGUE.slow_gravity.gravitySpeedFactor;
    return {
      effectiveDropIntervalMs: Math.round(params.baseDropIntervalMs / factor),
      activeEffect: 'slow_gravity',
      remainingMs: params.boostState.slots.slow_gravity.activeRemainingMs,
    };
  }
  if (params.milestoneSlowMoRemainingMs > 0) {
    const safeFactor = Math.max(0.2, Math.min(1, params.milestoneSlowMoFactor));
    return {
      effectiveDropIntervalMs: Math.round(params.baseDropIntervalMs / safeFactor),
      activeEffect: 'milestone_slow_mo',
      remainingMs: params.milestoneSlowMoRemainingMs,
    };
  }
  return {
    effectiveDropIntervalMs: params.baseDropIntervalMs,
    activeEffect: 'normal',
    remainingMs: 0,
  };
}

/**
 * Deterministic Stack Shield board recovery (FE-041.3):
 * Clears the top N occupied visible rows (default 3) using the exact same pure recovery
 * primitive as Revive, awarding 0 points and 0 lines.
 */
export function applyStackShieldRecovery(
  board: BoardMatrix,
  activePieceType?: TetrominoType
) {
  const rows = V27_BOOST_CATALOGUE.stack_shield.clearTopOccupiedRows ?? 3;
  return applyDeterministicReviveRecovery(board, activePieceType, rows);
}

/**
 * Server-side validation of submitted `boostEvents` transcript (FE-041.6, AT-041-003).
 * Checks valid boost types, contiguous seq, max uses, cooldown intervals, duration bounds,
 * and non-overlapping gravity modifiers (including against milestone slow-motion events).
 */
export function validateBoostTranscript(params: {
  mode: GameMode;
  elapsedMs: number;
  totalPlacements: number;
  boostEvents?: BoostActivationEvent[];
  slowMotionWindows?: Array<{ startMs: number; endMs: number }>;
}): { valid: boolean; sanitized: BoostActivationEvent[]; reasonCodes: string[] } {
  const events = params.boostEvents;
  if (!events || events.length === 0) {
    return { valid: true, sanitized: [], reasonCodes: [] };
  }

  const usesByType: Record<BoostType, number> = {
    slow_gravity: 0,
    stack_shield: 0,
    gap_repair: 0,
    time_freeze: 0,
  };
  const lastElapsedByType: Partial<Record<BoostType, number>> = {};
  const gravityWindows: Array<{ startMs: number; endMs: number }> = [
    ...(params.slowMotionWindows ?? []),
  ];
  const sanitized: BoostActivationEvent[] = [];
  let prevElapsed = -1;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (
      !ev ||
      typeof ev.seq !== 'number' ||
      ev.seq !== i ||
      !(ev.boostType in V27_BOOST_CATALOGUE) ||
      typeof ev.activatedAtElapsedMs !== 'number' ||
      !Number.isFinite(ev.activatedAtElapsedMs) ||
      ev.activatedAtElapsedMs < 0 ||
      ev.activatedAtElapsedMs > params.elapsedMs + 2000 ||
      typeof ev.atPlacementSeq !== 'number' ||
      !Number.isInteger(ev.atPlacementSeq) ||
      ev.atPlacementSeq < 0 ||
      ev.atPlacementSeq > params.totalPlacements
    ) {
      return { valid: false, sanitized: [], reasonCodes: ['INVALID_BOOST_EVENT'] };
    }

    if (ev.activatedAtElapsedMs < prevElapsed) {
      return { valid: false, sanitized: [], reasonCodes: ['NON_MONOTONIC_BOOST_TIMESTAMPS'] };
    }
    prevElapsed = ev.activatedAtElapsedMs;

    const def = V27_BOOST_CATALOGUE[ev.boostType];
    if (!def.enabled) {
      return { valid: false, sanitized: [], reasonCodes: ['BOOST_DISABLED'] };
    }

    if (ev.activatedAtElapsedMs < def.minActivationElapsedMs) {
      return { valid: false, sanitized: [], reasonCodes: ['BOOST_ACTIVATION_WINDOW_VIOLATION'] };
    }

    if (Math.abs((ev.durationMs ?? def.durationMs) - def.durationMs) > 100) {
      return { valid: false, sanitized: [], reasonCodes: ['INVALID_BOOST_DURATION'] };
    }

    usesByType[ev.boostType] += 1;
    if (usesByType[ev.boostType] > def.maxUsesPerSession) {
      return { valid: false, sanitized: [], reasonCodes: ['BOOST_USAGE_LIMIT_EXCEEDED'] };
    }

    const prevTypeMs = lastElapsedByType[ev.boostType];
    if (prevTypeMs !== undefined && ev.activatedAtElapsedMs - prevTypeMs < def.cooldownMs - 250) {
      return { valid: false, sanitized: [], reasonCodes: ['BOOST_COOLDOWN_VIOLATION'] };
    }
    lastElapsedByType[ev.boostType] = ev.activatedAtElapsedMs;

    if (def.exclusiveGravityModifier && def.durationMs > 0) {
      const startMs = ev.activatedAtElapsedMs;
      const endMs = startMs + def.durationMs;
      const overlaps = gravityWindows.some(
        (w) => startMs < w.endMs - 200 && endMs > w.startMs + 200
      );
      if (overlaps) {
        return { valid: false, sanitized: [], reasonCodes: ['OVERLAPPING_GRAVITY_BOOST_EVENT'] };
      }
      gravityWindows.push({ startMs, endMs });
    }

    sanitized.push({
      seq: i,
      boostType: ev.boostType,
      activatedAtElapsedMs: Math.round(ev.activatedAtElapsedMs),
      atPlacementSeq: ev.atPlacementSeq,
      durationMs: def.durationMs,
    });
  }

  return { valid: true, sanitized, reasonCodes: [] };
}
