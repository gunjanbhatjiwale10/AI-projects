/**
 * Blocato® Arcade - Server-Side Competitive Session & Mandatory Seeded Replay Anti-Cheat Engine
 * (BR-004, BR-005, BR-006, SEC-A04, SEC-A05, SEC-A06, SEC-A07, SEC-A08)
 *
 * Issues single-use session nonces + deterministic 32-bit 7-bag seeds stored in durable shared
 * storage, enforces mandatory complete & strictly ordered seeded placement replay for all
 * ranked modes (Marathon, Sprint, Ultra), recomputes authoritative line-wipe (1x-4x) scores,
 * enforces atomic session consumption & idempotency, and signs verification receipts.
 */

import crypto from 'node:crypto';
import {
  BagRandomizer,
  calculateScore,
  clearLinesFromMatrix,
  createEmptyBoard,
  findCompletedLines,
  getSpawnPosition,
  isTSpinMove,
  isValidPosition,
  lockPieceToMatrix,
} from '../utils/tetrisLogic.ts';
import type { GameMode, Rotation, TetrominoType } from '../types/tetris.ts';
import {
  resolvePreviousSessionSigningSecret,
  resolveSessionSigningSecret,
} from './security.ts';
import {
  FileBackedDurableSessionStore,
  type AtomicReviveOutcome,
  type DurableSessionStore,
} from './sessionStore.ts';
import {
  COIN_ECONOMY_CONFIG,
  SLOW_MOTION_CONFIG,
  SLOW_MOTION_MAX_DURATION_MS,
  SLOW_MOTION_MIN_DURATION_MS,
} from '../config/gameplayConfig.ts';
import {
  applyDeterministicReviveRecovery,
  type SlowMotionEvent,
} from '../utils/gameplayEnhancements.ts';
import {
  V27_RESCUE_BRICK_CONFIG,
  V27_RULESET_VERSIONS,
} from '../config/v27RulesetConfig.ts';
import {
  applyStackShieldRecovery,
  computeDeterministicRescueMilestones,
  createInitialConsecutiveStreakState,
  evaluateConsecutiveClearBonus,
  hasStackDangerHeight,
  isValidRescueBrickPosition,
  lockRescueBrickToMatrix,
  validateBoostTranscript,
  type BoostActivationEvent,
  type RescueBrickEvent,
} from '../utils/v27Gameplay.ts';

export const RULESET_VERSION = V27_RULESET_VERSIONS.rulesetVersion;
export const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
export const MAX_ACTIVE_SESSIONS = 4000;
export const MAX_IDEMPOTENCY_ENTRIES = 4000;
export const MAX_REPLAY_PLACEMENTS = 6000;

const VALID_PIECE_TYPES = new Set<TetrominoType>(['I', 'J', 'L', 'O', 'S', 'T', 'Z']);
const VALID_ROTATIONS = new Set<Rotation>([0, 1, 2, 3]);
const RANKED_MODES = new Set<GameMode>(['marathon', 'sprint', 'ultra']);

export interface ClearEvent {
  seq: number;
  linesCleared: 1 | 2 | 3 | 4;
  isTSpin: boolean;
  elapsedMs: number;
  piecesSinceLastClear: number;
}

export interface PiecePlacement {
  seq: number;
  pieceType: TetrominoType;
  rotation: Rotation;
  x: number;
  y: number;
  usedHold: boolean;
  isTSpin: boolean;
  elapsedMs: number;
  /** v2.7 FE-040: True when this placement is a 1x1 Magical Rescue Brick */
  isRescueBrick?: boolean;
}

export interface CompetitiveSession {
  sessionId: string;
  nonce: string;
  seed: number;
  userId: string;
  mode: GameMode;
  rulesetVersion: string;
  scoringConfigVersion?: string;
  boostConfigVersion?: string;
  rescueBrickConfigVersion?: string;
  startedAtMs: number;
  expiresAtMs: number;
  consumed: boolean;
  reviveUsed?: boolean;
  reviveCount?: number;
  reviveTransactionId?: string;
  revivePlacementSeq?: number;
}

export interface VerifyRunInput {
  userId: string;
  sessionId?: string;
  nonce?: string;
  idempotencyKey: string;
  mode: GameMode;
  claimedScore: number;
  claimedLines: number;
  claimedLevel: number;
  elapsedMs: number;
  piecesDropped: number;
  events: ClearEvent[];
  placements?: PiecePlacement[];
  slowMotionEvents?: SlowMotionEvent[];
  boostEvents?: BoostActivationEvent[];
  rescueBrickEvents?: RescueBrickEvent[];
  claimedConsecutiveBonus?: number;
  claimedMaxQuadStreak?: number;
  claimedMaxTripleStreak?: number;
  claimedRevived?: boolean;
  isVictory?: boolean;
  offlineFallback?: boolean;
}

export interface VerificationResult {
  accepted: boolean;
  validationStatus: 'verified' | 'flagged' | 'rejected';
  verifiedScore: number;
  baseScore?: number;
  consecutiveBonusTotal?: number;
  maxQuadStreak?: number;
  maxTripleStreak?: number;
  rescueBricksUsed?: number;
  lines: number;
  level: number;
  elapsedMs: number;
  sessionId: string;
  rulesetVersion: string;
  scoringConfigVersion?: string;
  boostConfigVersion?: string;
  rescueBrickConfigVersion?: string;
  reasonCodes: string[];
  verificationSignature: string;
  replayVerified?: boolean;
  replayedIdempotency?: boolean;
  revived?: boolean;
  reviveCount?: number;
  reviveTransactionId?: string;
  slowMotionEvents?: SlowMotionEvent[];
  boostEvents?: BoostActivationEvent[];
  rescueBrickEvents?: RescueBrickEvent[];
  quads?: number;
  tSpins?: number;
  maxCombo?: number;
  /** v2.5 Section 37.2: Backend-verifiable terminal state & replay facts */
  piecesProcessed?: number;
  terminalStateVerified?: boolean;
  terminalReason?: 'top_out' | 'sprint_complete' | 'ultra_timeout' | 'none';
  wallClockMs?: number;
}

export interface ReplaySimulationResult {
  valid: boolean;
  score: number;
  baseScore?: number;
  consecutiveBonusTotal?: number;
  maxQuadStreak?: number;
  maxTripleStreak?: number;
  rescueBricksUsed?: number;
  lines: number;
  level: number;
  piecesProcessed: number;
  quads?: number;
  tSpins?: number;
  maxCombo?: number;
  reviveApplied?: boolean;
  /** True when the next 7-bag piece cannot spawn on the reconstructed board (genuine top-out) */
  topOutDetected?: boolean;
  /** True when Sprint 40L reaches >= 40 verified lines */
  sprintObjectiveCompleted?: boolean;
  lastPlacementElapsedMs?: number;
  reasonCodes: string[];
}

export interface ReceiptSignaturePayload {
  userId: string;
  sessionId: string;
  mode: GameMode;
  verifiedScore: number;
  lines: number;
  elapsedMs: number;
  rulesetVersion: string;
}

function getActiveSigningSecret(): string {
  return resolveSessionSigningSecret();
}

function getPreviousSigningSecret(): string | null {
  return resolvePreviousSessionSigningSecret();
}

function buildCanonicalReceipt(payload: ReceiptSignaturePayload): string {
  return [
    payload.userId,
    payload.sessionId,
    payload.mode,
    payload.verifiedScore,
    payload.lines,
    payload.elapsedMs,
    payload.rulesetVersion,
  ].join('|');
}

function hmacHex(secret: string, canonical: string): string {
  return crypto.createHmac('sha256', secret).update(canonical).digest('hex');
}

export function signVerificationReceipt(
  payload: ReceiptSignaturePayload,
  secretOverride?: string
): string {
  return hmacHex(secretOverride || getActiveSigningSecret(), buildCanonicalReceipt(payload));
}

/**
 * Verifies a receipt signature against the active signing secret and optional rotation secret (BR-006).
 * Uses constant-time comparison to prevent timing leaks.
 */
export function verifyReceiptSignature(
  payload: ReceiptSignaturePayload,
  signature: string,
  options?: { currentSecret?: string; previousSecret?: string | null }
): boolean {
  if (!signature || !/^[a-f0-9]{64}$/.test(signature)) {
    return false;
  }
  const canonical = buildCanonicalReceipt(payload);
  const current = options?.currentSecret ?? getActiveSigningSecret();
  const previous =
    options?.previousSecret !== undefined ? options.previousSecret : getPreviousSigningSecret();
  const providedBuf = Buffer.from(signature, 'hex');

  const candidates = previous ? [current, previous] : [current];
  for (const secret of candidates) {
    const expectedBuf = Buffer.from(hmacHex(secret, canonical), 'hex');
    if (
      expectedBuf.length === providedBuf.length &&
      crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      return true;
    }
  }
  return false;
}

export interface ReplayOptions {
  reviveAtSeq?: number;
  clearTopOccupiedRows?: number;
  boostEvents?: BoostActivationEvent[];
  rescueBrickEvents?: RescueBrickEvent[];
  enableConsecutiveBonuses?: boolean;
}

/**
 * Deterministic server-side board replay against a server-issued 7-bag seed
 * (BR-004, SEC-A04, SEC-A05, v1.4 Section 16, v2.7 FE-040/041/042/COMP-007).
 * Enforces strictly contiguous `seq === i`, piece sequence, hold-slot transitions,
 * optional deterministic revive & Stack Shield recovery, server-seeded Magical Rescue Brick
 * authorization and placement legality, matrix collision & grounding legality, 3-corner T-Spin
 * claims, line clears, combo, B2B, unchanged base line-wipe scoring (1x-4x), and independently
 * derived additive consecutive-clear streak bonuses.
 */
export function replaySeededPlacements(
  seed: number,
  mode: GameMode,
  placements: PiecePlacement[],
  options?: ReplayOptions
): ReplaySimulationResult {
  if (!Array.isArray(placements)) {
    return {
      valid: false,
      score: 0,
      baseScore: 0,
      consecutiveBonusTotal: 0,
      lines: 0,
      level: 1,
      piecesProcessed: 0,
      reasonCodes: ['INVALID_PLACEMENTS_PAYLOAD'],
    };
  }

  if (placements.length === 0) {
    return {
      valid: false,
      score: 0,
      baseScore: 0,
      consecutiveBonusTotal: 0,
      lines: 0,
      level: 1,
      piecesProcessed: 0,
      reasonCodes: ['EMPTY_PLACEMENTS_TRANSCRIPT'],
    };
  }

  if (placements.length > MAX_REPLAY_PLACEMENTS) {
    return {
      valid: false,
      score: 0,
      baseScore: 0,
      consecutiveBonusTotal: 0,
      lines: 0,
      level: 1,
      piecesProcessed: 0,
      reasonCodes: ['PLACEMENTS_LIMIT_EXCEEDED'],
    };
  }

  const reviveAtSeq = options?.reviveAtSeq;
  if (
    reviveAtSeq !== undefined &&
    (!Number.isInteger(reviveAtSeq) || reviveAtSeq < 0 || reviveAtSeq > placements.length)
  ) {
    return {
      valid: false,
      score: 0,
      baseScore: 0,
      consecutiveBonusTotal: 0,
      lines: 0,
      level: 1,
      piecesProcessed: 0,
      reasonCodes: ['INVALID_REVIVE_SEQUENCE_INDEX'],
    };
  }

  const boostEvents = options?.boostEvents ?? [];
  const enableConsecutiveBonuses = options?.enableConsecutiveBonuses !== false;
  const seededRescueMilestones = computeDeterministicRescueMilestones(seed, mode);
  const stackShieldSeqs = new Set<number>();
  for (const ev of boostEvents) {
    if (ev.boostType === 'stack_shield') {
      if (ev.atPlacementSeq < 0 || ev.atPlacementSeq > placements.length) {
        return {
          valid: false,
          score: 0,
          baseScore: 0,
          consecutiveBonusTotal: 0,
          lines: 0,
          level: 1,
          piecesProcessed: 0,
          reasonCodes: ['INVALID_BOOST_EVENT'],
        };
      }
      stackShieldSeqs.add(ev.atPlacementSeq);
    }
  }

  const bag = new BagRandomizer(seed);
  let board = createEmptyBoard();
  let activeType: TetrominoType = bag.next();
  let holdType: TetrominoType | null = null;

  let baseScore = 0;
  let score = 0;
  let streakState = createInitialConsecutiveStreakState();
  let totalLines = 0;
  let level = 1;
  let combo = -1;
  let maxCombo = 0;
  let quads = 0;
  let tSpins = 0;
  let backToBack = false;
  let prevElapsed = -1;
  let reviveApplied = false;
  let standardPiecesProcessed = 0;
  let rescueBricksUsed = 0;

  for (let i = 0; i < placements.length; i++) {
    // Apply deterministic Stack Shield recovery immediately before placement i when recorded (FE-041.3 / AT-041-003)
    if (stackShieldSeqs.has(i)) {
      if (!hasStackDangerHeight(board)) {
        return {
          valid: false,
          score,
          baseScore,
          consecutiveBonusTotal: streakState.totalConsecutiveBonus,
          lines: totalLines,
          level,
          piecesProcessed: i,
          reasonCodes: ['STACK_SHIELD_NOT_IN_DANGER_ZONE'],
        };
      }
      const shieldRecovery = applyStackShieldRecovery(board, activeType);
      board = shieldRecovery.board;
    }

    // Apply deterministic revive board recovery immediately before the post-revive placement (Section 16)
    if (reviveAtSeq !== undefined && i === reviveAtSeq) {
      const recovery = applyDeterministicReviveRecovery(
        board,
        activeType,
        options?.clearTopOccupiedRows ?? COIN_ECONOMY_CONFIG.reviveClearTopOccupiedRows
      );
      board = recovery.board;
      reviveApplied = true;
    }

    const p = placements[i];
    if (
      !p ||
      typeof p.seq !== 'number' ||
      !Number.isInteger(p.seq) ||
      !VALID_PIECE_TYPES.has(p.pieceType) ||
      !VALID_ROTATIONS.has(p.rotation) ||
      typeof p.x !== 'number' ||
      !Number.isInteger(p.x) ||
      typeof p.y !== 'number' ||
      !Number.isInteger(p.y) ||
      typeof p.elapsedMs !== 'number' ||
      !Number.isFinite(p.elapsedMs) ||
      p.elapsedMs < 0
    ) {
      return {
        valid: false,
        score,
        baseScore,
        consecutiveBonusTotal: streakState.totalConsecutiveBonus,
        lines: totalLines,
        level,
        piecesProcessed: i,
        reasonCodes: ['MALFORMED_PLACEMENT_EVENT'],
      };
    }

    // Strict contiguous sequence check catches out-of-order, duplicated, or skipped placements (SEC-A05)
    if (p.seq !== i) {
      return {
        valid: false,
        score,
        baseScore,
        consecutiveBonusTotal: streakState.totalConsecutiveBonus,
        lines: totalLines,
        level,
        piecesProcessed: i,
        reasonCodes: ['NON_CONTIGUOUS_PLACEMENT_SEQUENCE'],
      };
    }

    if (p.elapsedMs < prevElapsed) {
      return {
        valid: false,
        score,
        baseScore,
        consecutiveBonusTotal: streakState.totalConsecutiveBonus,
        lines: totalLines,
        level,
        piecesProcessed: i,
        reasonCodes: ['NON_MONOTONIC_PLACEMENT_TIMESTAMPS'],
      };
    }
    prevElapsed = p.elapsedMs;

    // v2.7 FE-040: Deterministic server-verified Magical Rescue Brick (1x1 repair cell)
    if (p.isRescueBrick) {
      if (!V27_RESCUE_BRICK_CONFIG.enabled || !V27_RESCUE_BRICK_CONFIG.eligibleModes.includes(mode)) {
        return {
          valid: false,
          score,
          baseScore,
          consecutiveBonusTotal: streakState.totalConsecutiveBonus,
          lines: totalLines,
          level,
          piecesProcessed: i,
          reasonCodes: ['RESCUE_BRICK_NOT_ENABLED'],
        };
      }
      if (p.usedHold) {
        return {
          valid: false,
          score,
          baseScore,
          consecutiveBonusTotal: streakState.totalConsecutiveBonus,
          lines: totalLines,
          level,
          piecesProcessed: i,
          reasonCodes: ['ILLEGAL_RESCUE_BRICK_HOLD'],
        };
      }
      if (p.rotation !== 0) {
        return {
          valid: false,
          score,
          baseScore,
          consecutiveBonusTotal: streakState.totalConsecutiveBonus,
          lines: totalLines,
          level,
          piecesProcessed: i,
          reasonCodes: ['ILLEGAL_RESCUE_BRICK_ROTATION'],
        };
      }
      if (p.isTSpin) {
        return {
          valid: false,
          score,
          baseScore,
          consecutiveBonusTotal: streakState.totalConsecutiveBonus,
          lines: totalLines,
          level,
          piecesProcessed: i,
          reasonCodes: ['FORGED_TSPIN_CLAIMED'],
        };
      }
      if (rescueBricksUsed + 1 > V27_RESCUE_BRICK_CONFIG.maxRescueBricksPerSession) {
        return {
          valid: false,
          score,
          baseScore,
          consecutiveBonusTotal: streakState.totalConsecutiveBonus,
          lines: totalLines,
          level,
          piecesProcessed: i,
          reasonCodes: ['RESCUE_BRICK_LIMIT_EXCEEDED'],
        };
      }

      const seededUnlocked = seededRescueMilestones.filter(
        (m) => standardPiecesProcessed >= m
      ).length;
      const gapRepairGranted = boostEvents.filter(
        (ev) => ev.boostType === 'gap_repair' && ev.atPlacementSeq <= i
      ).length;
      const authorizedRescueCount = Math.min(
        V27_RESCUE_BRICK_CONFIG.maxRescueBricksPerSession,
        seededUnlocked + gapRepairGranted
      );

      if (rescueBricksUsed + 1 > authorizedRescueCount) {
        return {
          valid: false,
          score,
          baseScore,
          consecutiveBonusTotal: streakState.totalConsecutiveBonus,
          lines: totalLines,
          level,
          piecesProcessed: i,
          reasonCodes: ['FORGED_RESCUE_BRICK'],
        };
      }

      const pos = { x: p.x, y: p.y };
      if (!isValidRescueBrickPosition(board, pos)) {
        return {
          valid: false,
          score,
          baseScore,
          consecutiveBonusTotal: streakState.totalConsecutiveBonus,
          lines: totalLines,
          level,
          piecesProcessed: i,
          reasonCodes: ['ILLEGAL_PLACEMENT_COLLISION'],
        };
      }
      if (isValidRescueBrickPosition(board, { x: pos.x, y: pos.y + 1 })) {
        return {
          valid: false,
          score,
          baseScore,
          consecutiveBonusTotal: streakState.totalConsecutiveBonus,
          lines: totalLines,
          level,
          piecesProcessed: i,
          reasonCodes: ['FLOATING_PLACEMENT_DETECTED'],
        };
      }

      board = lockRescueBrickToMatrix(board, pos);
      rescueBricksUsed += 1;

      const completedLines = findCompletedLines(board);
      const linesCount = completedLines.length;
      const newCombo = linesCount > 0 ? combo + 1 : -1;
      const { points, isB2B } = calculateScore(
        linesCount,
        level,
        false,
        backToBack,
        newCombo
      );

      baseScore += points;
      if (enableConsecutiveBonuses) {
        const streakEval = evaluateConsecutiveClearBonus(linesCount, streakState);
        streakState = streakEval.nextState;
      }
      score = baseScore + streakState.totalConsecutiveBonus;

      totalLines += linesCount;
      level = mode === 'zen' ? 1 : Math.floor(totalLines / 10) + 1;
      combo = newCombo;
      if (newCombo > maxCombo) maxCombo = newCombo;
      if (linesCount === 4) quads += 1;
      backToBack = linesCount > 0 ? isB2B : backToBack;

      if (linesCount > 0) {
        board = clearLinesFromMatrix(board, completedLines);
      }

      // Rescue Brick does NOT advance the 7-bag sequence; activeType resumes cleanly next turn
      continue;
    }

    // Apply optional single-use hold transition for this piece turn
    if (p.usedHold) {
      if (holdType === null) {
        holdType = activeType;
        activeType = bag.next();
      } else {
        const swapped = holdType;
        holdType = activeType;
        activeType = swapped;
      }
    }

    if (p.pieceType !== activeType) {
      return {
        valid: false,
        score,
        baseScore,
        consecutiveBonusTotal: streakState.totalConsecutiveBonus,
        lines: totalLines,
        level,
        piecesProcessed: i,
        reasonCodes: ['ILLEGAL_PIECE_SEQUENCE'],
      };
    }

    const pos = { x: p.x, y: p.y };
    if (!isValidPosition(board, p.pieceType, p.rotation, pos)) {
      return {
        valid: false,
        score,
        baseScore,
        consecutiveBonusTotal: streakState.totalConsecutiveBonus,
        lines: totalLines,
        level,
        piecesProcessed: i,
        reasonCodes: ['ILLEGAL_PLACEMENT_COLLISION'],
      };
    }

    // Piece must be grounded (cannot fall 1 row further) when locked
    if (isValidPosition(board, p.pieceType, p.rotation, { x: pos.x, y: pos.y + 1 })) {
      return {
        valid: false,
        score,
        baseScore,
        consecutiveBonusTotal: streakState.totalConsecutiveBonus,
        lines: totalLines,
        level,
        piecesProcessed: i,
        reasonCodes: ['FLOATING_PLACEMENT_DETECTED'],
      };
    }

    const activePieceObj = {
      type: p.pieceType,
      rotation: p.rotation,
      position: pos,
    };

    const claimedTSpin = Boolean(p.isTSpin);
    if (claimedTSpin && !isTSpinMove(board, activePieceObj, true)) {
      return {
        valid: false,
        score,
        baseScore,
        consecutiveBonusTotal: streakState.totalConsecutiveBonus,
        lines: totalLines,
        level,
        piecesProcessed: i,
        reasonCodes: ['FORGED_TSPIN_CLAIMED'],
      };
    }

    board = lockPieceToMatrix(board, activePieceObj);
    standardPiecesProcessed += 1;
    const completedLines = findCompletedLines(board);
    const linesCount = completedLines.length;

    const newCombo = linesCount > 0 ? combo + 1 : -1;
    const { points, isB2B } = calculateScore(
      linesCount,
      level,
      claimedTSpin,
      backToBack,
      newCombo
    );

    baseScore += points;
    if (enableConsecutiveBonuses) {
      const streakEval = evaluateConsecutiveClearBonus(linesCount, streakState);
      streakState = streakEval.nextState;
    }
    score = baseScore + streakState.totalConsecutiveBonus;

    totalLines += linesCount;
    level = mode === 'zen' ? 1 : Math.floor(totalLines / 10) + 1;
    combo = newCombo;
    if (newCombo > maxCombo) maxCombo = newCombo;
    if (linesCount === 4) quads += 1;
    if (claimedTSpin && linesCount > 0) tSpins += 1;
    backToBack = linesCount > 0 ? isB2B : backToBack;

    if (linesCount > 0) {
      board = clearLinesFromMatrix(board, completedLines);
    }

    activeType = bag.next();
  }

  if (stackShieldSeqs.has(placements.length)) {
    if (!hasStackDangerHeight(board)) {
      return {
        valid: false,
        score,
        baseScore,
        consecutiveBonusTotal: streakState.totalConsecutiveBonus,
        lines: totalLines,
        level,
        piecesProcessed: placements.length,
        reasonCodes: ['STACK_SHIELD_NOT_IN_DANGER_ZONE'],
      };
    }
    const shieldRecovery = applyStackShieldRecovery(board, activeType);
    board = shieldRecovery.board;
  }

  if (reviveAtSeq !== undefined && reviveAtSeq === placements.length && !reviveApplied) {
    const recovery = applyDeterministicReviveRecovery(
      board,
      activeType,
      options?.clearTopOccupiedRows ?? COIN_ECONOMY_CONFIG.reviveClearTopOccupiedRows
    );
    board = recovery.board;
    reviveApplied = true;
  }

  // v2.5 Section 37.2: Backend-verifiable terminal state from reconstructed board + next deterministic piece
  const nextSpawnPos = getSpawnPosition(activeType);
  const topOutDetected = !isValidPosition(board, activeType, 0, nextSpawnPos);
  const sprintObjectiveCompleted = mode === 'sprint' && totalLines >= 40;

  return {
    valid: true,
    score,
    baseScore,
    consecutiveBonusTotal: streakState.totalConsecutiveBonus,
    maxQuadStreak: streakState.maxQuadStreak,
    maxTripleStreak: streakState.maxTripleStreak,
    rescueBricksUsed,
    lines: totalLines,
    level,
    piecesProcessed: placements.length,
    quads,
    tSpins,
    maxCombo,
    reviveApplied,
    topOutDetected,
    sprintObjectiveCompleted,
    lastPlacementElapsedMs: prevElapsed >= 0 ? prevElapsed : 0,
    reasonCodes: [],
  };
}

/**
 * Validates slow-motion events submitted in a session transcript (FE-001).
 * Ensures milestones belong to the configured mode table, durations fall within 5-10s,
 * activations do not stack/overlap, and every claimed milestone was actually reached.
 */
export function validateSlowMotionTranscript(
  mode: GameMode,
  authoritativeScore: number,
  elapsedMs: number,
  events?: SlowMotionEvent[]
): { valid: boolean; sanitized: SlowMotionEvent[]; reasonCodes: string[] } {
  if (!events || events.length === 0) {
    return { valid: true, sanitized: [], reasonCodes: [] };
  }

  const cfg = SLOW_MOTION_CONFIG[mode];
  if (!cfg || !cfg.enabled) {
    return { valid: false, sanitized: [], reasonCodes: ['SLOW_MOTION_NOT_ENABLED_FOR_MODE'] };
  }

  if (events.length > cfg.maxActivationsPerSession) {
    return { valid: false, sanitized: [], reasonCodes: ['SLOW_MOTION_LIMIT_EXCEEDED'] };
  }

  const allowedMilestones = new Set(cfg.milestones);
  const seenMilestones = new Set<number>();
  const sanitized: SlowMotionEvent[] = [];
  let prevEndMs = -1;

  for (const ev of events) {
    if (
      !ev ||
      typeof ev.milestoneScore !== 'number' ||
      typeof ev.triggeredAtElapsedMs !== 'number' ||
      typeof ev.durationMs !== 'number' ||
      typeof ev.gravitySpeedFactor !== 'number' ||
      !allowedMilestones.has(ev.milestoneScore) ||
      seenMilestones.has(ev.milestoneScore) ||
      ev.milestoneScore > authoritativeScore ||
      ev.durationMs < SLOW_MOTION_MIN_DURATION_MS ||
      ev.durationMs > SLOW_MOTION_MAX_DURATION_MS ||
      ev.triggeredAtElapsedMs < 0 ||
      ev.triggeredAtElapsedMs > elapsedMs + 2000 ||
      Math.abs(ev.gravitySpeedFactor - cfg.gravitySpeedFactor) > 0.01
    ) {
      return { valid: false, sanitized: [], reasonCodes: ['INVALID_SLOW_MOTION_EVENT'] };
    }

    // Prevent stacked/overlapping slow-motion windows
    if (prevEndMs >= 0 && ev.triggeredAtElapsedMs < prevEndMs) {
      return { valid: false, sanitized: [], reasonCodes: ['OVERLAPPING_SLOW_MOTION_EVENT'] };
    }

    seenMilestones.add(ev.milestoneScore);
    prevEndMs = ev.triggeredAtElapsedMs + ev.durationMs;
    sanitized.push({
      milestoneScore: ev.milestoneScore,
      triggeredAtElapsedMs: Math.round(ev.triggeredAtElapsedMs),
      durationMs: Math.round(ev.durationMs),
      gravitySpeedFactor: cfg.gravitySpeedFactor,
    });
  }

  return { valid: true, sanitized, reasonCodes: [] };
}

/**
 * Deterministic server-side line-wipe score recomputation matching src/utils/tetrisLogic.ts.
 * Zero points for piece drops or locks without line clears.
 * Also independently derives v2.7 additive consecutive-clear bonuses (`FE-042.10`).
 * By default (`includeConsecutiveBonuses` omitted/false), `score` returns legacy base score
 * for backward compatibility; pass `{ includeConsecutiveBonuses: true }` for v2.7 combined total.
 */
export function recomputeScoreFromEvents(
  events: ClearEvent[],
  mode: GameMode,
  options?: { includeConsecutiveBonuses?: boolean }
): {
  score: number;
  baseScore: number;
  consecutiveBonusTotal: number;
  maxQuadStreak: number;
  maxTripleStreak: number;
  lines: number;
  level: number;
  validSequence: boolean;
  reasonCodes: string[];
} {
  let baseScore = 0;
  let streakState = createInitialConsecutiveStreakState();
  let totalLines = 0;
  let level = 1;
  let combo = -1;
  let backToBack = false;
  let prevElapsed = -1;
  const reasonCodes: string[] = [];

  if (!Array.isArray(events)) {
    return {
      score: 0,
      baseScore: 0,
      consecutiveBonusTotal: 0,
      maxQuadStreak: 0,
      maxTripleStreak: 0,
      lines: 0,
      level: 1,
      validSequence: false,
      reasonCodes: ['INVALID_EVENTS_PAYLOAD'],
    };
  }

  if (events.length > 5000) {
    return {
      score: 0,
      baseScore: 0,
      consecutiveBonusTotal: 0,
      maxQuadStreak: 0,
      maxTripleStreak: 0,
      lines: 0,
      level: 1,
      validSequence: false,
      reasonCodes: ['EVENTS_LIMIT_EXCEEDED'],
    };
  }

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (
      !ev ||
      typeof ev.linesCleared !== 'number' ||
      ![1, 2, 3, 4].includes(ev.linesCleared) ||
      typeof ev.elapsedMs !== 'number' ||
      ev.elapsedMs < 0 ||
      typeof ev.piecesSinceLastClear !== 'number' ||
      ev.piecesSinceLastClear < 1
    ) {
      reasonCodes.push('MALFORMED_CLEAR_EVENT');
      return {
        score: options?.includeConsecutiveBonuses
          ? baseScore + streakState.totalConsecutiveBonus
          : baseScore,
        baseScore,
        consecutiveBonusTotal: streakState.totalConsecutiveBonus,
        maxQuadStreak: streakState.maxQuadStreak,
        maxTripleStreak: streakState.maxTripleStreak,
        lines: totalLines,
        level,
        validSequence: false,
        reasonCodes,
      };
    }

    if (ev.elapsedMs < prevElapsed) {
      reasonCodes.push('NON_MONOTONIC_EVENT_TIMESTAMPS');
      return {
        score: options?.includeConsecutiveBonuses
          ? baseScore + streakState.totalConsecutiveBonus
          : baseScore,
        baseScore,
        consecutiveBonusTotal: streakState.totalConsecutiveBonus,
        maxQuadStreak: streakState.maxQuadStreak,
        maxTripleStreak: streakState.maxTripleStreak,
        lines: totalLines,
        level,
        validSequence: false,
        reasonCodes,
      };
    }
    prevElapsed = ev.elapsedMs;

    // If more than 1 piece locked since the last clear, at least one 0-line lock occurred -> combo resets to -1
    if (i > 0 && ev.piecesSinceLastClear > 1) {
      combo = -1;
    }

    const newCombo = combo + 1;
    const { points, isB2B } = calculateScore(
      ev.linesCleared,
      level,
      Boolean(ev.isTSpin),
      backToBack,
      newCombo
    );

    baseScore += points;
    const streakEval = evaluateConsecutiveClearBonus(ev.linesCleared, streakState);
    streakState = streakEval.nextState;

    totalLines += ev.linesCleared;
    level = mode === 'zen' ? 1 : Math.floor(totalLines / 10) + 1;
    combo = newCombo;
    backToBack = isB2B;
  }

  return {
    score: options?.includeConsecutiveBonuses
      ? baseScore + streakState.totalConsecutiveBonus
      : baseScore,
    baseScore,
    consecutiveBonusTotal: streakState.totalConsecutiveBonus,
    maxQuadStreak: streakState.maxQuadStreak,
    maxTripleStreak: streakState.maxTripleStreak,
    lines: totalLines,
    level,
    validSequence: true,
    reasonCodes,
  };
}

function buildRejectedResult(
  sessionId: string,
  elapsedMs: number,
  reasonCodes: string[]
): VerificationResult {
  return {
    accepted: false,
    validationStatus: 'rejected',
    verifiedScore: 0,
    baseScore: 0,
    consecutiveBonusTotal: 0,
    lines: 0,
    level: 1,
    elapsedMs,
    sessionId,
    rulesetVersion: V27_RULESET_VERSIONS.rulesetVersion,
    scoringConfigVersion: V27_RULESET_VERSIONS.scoringConfigVersion,
    boostConfigVersion: V27_RULESET_VERSIONS.boostConfigVersion,
    rescueBrickConfigVersion: V27_RULESET_VERSIONS.rescueBrickConfigVersion,
    reasonCodes,
    verificationSignature: 'rejected',
    replayVerified: false,
  };
}

export class CompetitiveSessionManager {
  private readonly store: DurableSessionStore;

  constructor(store?: DurableSessionStore) {
    this.store = store || new FileBackedDurableSessionStore();
  }

  startSession(userId: string, mode: GameMode, nowMs: number = Date.now()): CompetitiveSession {
    const sessionId = `sess_${crypto.randomBytes(12).toString('hex')}`;
    const nonce = crypto.randomBytes(16).toString('hex');
    const seed = crypto.randomInt(1, 0xffffffff);

    const session: CompetitiveSession = {
      sessionId,
      nonce,
      seed,
      userId,
      mode,
      rulesetVersion: V27_RULESET_VERSIONS.rulesetVersion,
      scoringConfigVersion: V27_RULESET_VERSIONS.scoringConfigVersion,
      boostConfigVersion: V27_RULESET_VERSIONS.boostConfigVersion,
      rescueBrickConfigVersion: V27_RULESET_VERSIONS.rescueBrickConfigVersion,
      startedAtMs: nowMs,
      expiresAtMs: nowMs + SESSION_TTL_MS,
      consumed: false,
    };

    this.store.saveSession(session, nowMs);
    return session;
  }

  getSession(sessionId: string): CompetitiveSession | undefined {
    return this.store.getSession(sessionId);
  }

  recordSessionRevive(params: {
    sessionId: string;
    userId: string;
    nonce?: string;
    transactionId: string;
    placementSeq: number;
    nowMs?: number;
  }): AtomicReviveOutcome {
    return this.store.recordSessionReviveAtomically({
      ...params,
      nowMs: params.nowMs ?? Date.now(),
    });
  }

  pruneExpired(nowMs: number = Date.now()): { removedSessions: number; removedReceipts: number } {
    return this.store.pruneExpired(nowMs);
  }

  /**
   * v2.6 DEV-087 / AT-SYNC-007: Read-only lookup of a prior durable verification receipt
   * by `(userId, idempotencyKey)` so queue reconciliation can confirm server acceptance
   * without creating duplicate scores.
   */
  lookupVerifiedByIdempotencyKey(
    userId: string,
    idempotencyKey: string,
    nowMs: number = Date.now()
  ): VerificationResult | undefined {
    const idemCompositeKey = `${userId}:${idempotencyKey}`;
    return this.store.getIdempotencyReceipt(idemCompositeKey, nowMs);
  }

  verifySubmission(input: VerifyRunInput, nowMs: number = Date.now()): VerificationResult {
    const idemCompositeKey = `${input.userId}:${input.idempotencyKey}`;
    const cached = this.store.getIdempotencyReceipt(idemCompositeKey, nowMs);
    if (cached) {
      return { ...cached, replayedIdempotency: true };
    }

    const reasonCodes: string[] = [];
    const safeElapsedMs = Math.max(0, Math.min(86400000, Math.round(input.elapsedMs || 0)));
    const isRankedMode = RANKED_MODES.has(input.mode);
    const isOfflineFallback = Boolean(input.offlineFallback);
    let resolvedSessionId = input.sessionId || `off_${crypto.randomBytes(10).toString('hex')}`;

    // 1. Online ranked runs require a valid single-use server session and a complete placement transcript (BR-004, BR-005)
    let activeSession: CompetitiveSession | undefined;

    if (!isOfflineFallback && input.sessionId) {
      // Pre-check mandatory ranked placements BEFORE consuming session only if malformed? No:
      // Rejecting missing/invalid ranked placements immediately after atomic consumption prevents probing a session nonce,
      // while idempotency stores the exact outcome if retried with the same key.
      const consumeOutcome = this.store.consumeSessionAtomically({
        sessionId: input.sessionId,
        userId: input.userId,
        nonce: input.nonce,
        mode: input.mode,
        nowMs,
      });

      if (!consumeOutcome.ok) {
        return buildRejectedResult(resolvedSessionId, safeElapsedMs, [consumeOutcome.reason]);
      }

      activeSession = consumeOutcome.session;
      resolvedSessionId = activeSession.sessionId;
    } else if (!isOfflineFallback && isRankedMode) {
      // Ranked online submission without a server-issued session is rejected
      return buildRejectedResult(resolvedSessionId, safeElapsedMs, ['SESSION_REQUIRED_FOR_RANKED']);
    } else {
      // Offline fallback or non-competitive Zen run without session — can NEVER be verified (SEC-A13)
      reasonCodes.push('OFFLINE_UNVERIFIED_SESSION');
    }

    // 2. Recompute score deterministically from line-wipe clear events + v2.7 additive streak bonuses
    const recomputed = recomputeScoreFromEvents(input.events, input.mode, {
      includeConsecutiveBonuses: true,
    });
    if (!recomputed.validSequence) {
      const rejected = buildRejectedResult(resolvedSessionId, safeElapsedMs, [
        ...reasonCodes,
        ...recomputed.reasonCodes,
      ]);
      this.store.saveIdempotencyReceipt(idemCompositeKey, rejected, nowMs);
      return rejected;
    }

    // 2a. Validate v2.7 Mid-Game Boost transcript (limits, cooldowns, non-overlapping gravity modifiers — FE-041.6 / AT-041-003)
    const slowMotionWindows = (input.slowMotionEvents ?? []).map((ev) => ({
      startMs: ev.triggeredAtElapsedMs,
      endMs: ev.triggeredAtElapsedMs + ev.durationMs,
    }));
    const boostCheck = validateBoostTranscript({
      mode: input.mode,
      elapsedMs: safeElapsedMs,
      totalPlacements: Array.isArray(input.placements) ? input.placements.length : input.piecesDropped,
      boostEvents: input.boostEvents,
      slowMotionWindows,
    });
    if (!boostCheck.valid) {
      const rejected = buildRejectedResult(resolvedSessionId, safeElapsedMs, boostCheck.reasonCodes);
      this.store.saveIdempotencyReceipt(idemCompositeKey, rejected, nowMs);
      return rejected;
    }

    let authoritativeScore = recomputed.score;
    let authoritativeBaseScore = recomputed.baseScore;
    let authoritativeConsecutiveBonus = recomputed.consecutiveBonusTotal;
    let authoritativeMaxQuadStreak = recomputed.maxQuadStreak;
    let authoritativeMaxTripleStreak = recomputed.maxTripleStreak;
    let authoritativeRescueBricksUsed = 0;
    let authoritativeLines = recomputed.lines;
    let authoritativeLevel = recomputed.level;
    let authoritativeQuads = 0;
    let authoritativeTSpins = 0;
    let authoritativeMaxCombo = 0;
    let authoritativePiecesProcessed = 0;
    let replayTopOutDetected = false;
    let replaySprintComplete = false;
    let replayVerified = false;

    // 2b. Mandatory deterministic seeded board replay for ranked online sessions (BR-004, SEC-A04, SEC-A05, COMP-007)
    if (isRankedMode && !isOfflineFallback && activeSession) {
      if (!Array.isArray(input.placements) || input.placements.length === 0) {
        const rejected = buildRejectedResult(resolvedSessionId, safeElapsedMs, [
          'MISSING_RANKED_PLACEMENTS',
        ]);
        this.store.saveIdempotencyReceipt(idemCompositeKey, rejected, nowMs);
        return rejected;
      }

      const replay = replaySeededPlacements(activeSession.seed, input.mode, input.placements, {
        ...(activeSession.reviveUsed
          ? {
              reviveAtSeq: activeSession.revivePlacementSeq,
              clearTopOccupiedRows: COIN_ECONOMY_CONFIG.reviveClearTopOccupiedRows,
            }
          : {}),
        boostEvents: boostCheck.sanitized,
        rescueBrickEvents: input.rescueBrickEvents,
        enableConsecutiveBonuses: true,
      });
      if (!replay.valid) {
        const rejected = buildRejectedResult(resolvedSessionId, safeElapsedMs, replay.reasonCodes);
        this.store.saveIdempotencyReceipt(idemCompositeKey, rejected, nowMs);
        return rejected;
      }

      // Catch truncated placement transcripts where client reports more dropped pieces than replayed (SEC-A05)
      if (input.piecesDropped > replay.piecesProcessed) {
        const rejected = buildRejectedResult(resolvedSessionId, safeElapsedMs, [
          'TRUNCATED_PLACEMENT_TRANSCRIPT',
        ]);
        this.store.saveIdempotencyReceipt(idemCompositeKey, rejected, nowMs);
        return rejected;
      }

      // Validate explicit rescueBrickEvents transcript matches replayed rescue placements (AT-040-003)
      if (Array.isArray(input.rescueBrickEvents) && input.rescueBrickEvents.length > 0) {
        const rescuePlacements = input.placements.filter((pl) => Boolean(pl.isRescueBrick));
        if (input.rescueBrickEvents.length !== rescuePlacements.length) {
          const rejected = buildRejectedResult(resolvedSessionId, safeElapsedMs, [
            'FORGED_RESCUE_BRICK_EVENT',
          ]);
          this.store.saveIdempotencyReceipt(idemCompositeKey, rejected, nowMs);
          return rejected;
        }
        for (let idx = 0; idx < input.rescueBrickEvents.length; idx++) {
          const rev = input.rescueBrickEvents[idx];
          const rpl = rescuePlacements[idx];
          if (
            !rev ||
            rev.placementSeq !== rpl.seq ||
            rev.x !== rpl.x ||
            rev.y !== rpl.y
          ) {
            const rejected = buildRejectedResult(resolvedSessionId, safeElapsedMs, [
              'FORGED_RESCUE_BRICK_EVENT',
            ]);
            this.store.saveIdempotencyReceipt(idemCompositeKey, rejected, nowMs);
            return rejected;
          }
        }
      }

      replayVerified = true;
      authoritativeScore = replay.score;
      authoritativeBaseScore = replay.baseScore ?? replay.score;
      authoritativeConsecutiveBonus = replay.consecutiveBonusTotal ?? 0;
      authoritativeMaxQuadStreak = replay.maxQuadStreak ?? 0;
      authoritativeMaxTripleStreak = replay.maxTripleStreak ?? 0;
      authoritativeRescueBricksUsed = replay.rescueBricksUsed ?? 0;
      authoritativeLines = replay.lines;
      authoritativeLevel = replay.level;
      authoritativeQuads = replay.quads ?? 0;
      authoritativeTSpins = replay.tSpins ?? 0;
      authoritativeMaxCombo = replay.maxCombo ?? 0;
      authoritativePiecesProcessed = replay.piecesProcessed;
      replayTopOutDetected = Boolean(replay.topOutDetected);
      replaySprintComplete = Boolean(replay.sprintObjectiveCompleted);

      if (input.events.length > 0 && replay.score !== recomputed.score) {
        reasonCodes.push('REPLAY_SCORE_MISMATCH');
      }
      if (input.events.length > 0 && replay.lines !== recomputed.lines) {
        reasonCodes.push('REPLAY_LINES_MISMATCH');
      }
      if (input.piecesDropped !== replay.piecesProcessed) {
        reasonCodes.push('PIECES_MISMATCH_DETECTED');
      }
    } else if (activeSession && Array.isArray(input.placements) && input.placements.length > 0) {
      // Optional replay validation for Zen mode when placements are supplied
      const replay = replaySeededPlacements(activeSession.seed, input.mode, input.placements, {
        boostEvents: boostCheck.sanitized,
        rescueBrickEvents: input.rescueBrickEvents,
        enableConsecutiveBonuses: true,
      });
      if (replay.valid) {
        replayVerified = true;
        authoritativeScore = replay.score;
        authoritativeBaseScore = replay.baseScore ?? replay.score;
        authoritativeConsecutiveBonus = replay.consecutiveBonusTotal ?? 0;
        authoritativeMaxQuadStreak = replay.maxQuadStreak ?? 0;
        authoritativeMaxTripleStreak = replay.maxTripleStreak ?? 0;
        authoritativeRescueBricksUsed = replay.rescueBricksUsed ?? 0;
        authoritativeLines = replay.lines;
        authoritativeLevel = replay.level;
        authoritativeQuads = replay.quads ?? 0;
        authoritativeTSpins = replay.tSpins ?? 0;
        authoritativeMaxCombo = replay.maxCombo ?? 0;
        authoritativePiecesProcessed = replay.piecesProcessed;
        replayTopOutDetected = Boolean(replay.topOutDetected);
        replaySprintComplete = Boolean(replay.sprintObjectiveCompleted);
      } else {
        reasonCodes.push(...replay.reasonCodes);
      }
    }

    // 2c. Never trust client-submitted revive claims alone (Section 16)
    const serverRevived = Boolean(activeSession?.reviveUsed);
    const serverReviveCount = serverRevived ? activeSession?.reviveCount || 1 : 0;
    const serverReviveTxId = serverRevived ? activeSession?.reviveTransactionId : undefined;
    if (input.claimedRevived && !serverRevived) {
      reasonCodes.push('UNVERIFIED_REVIVE_CLAIM');
    }

    // 2d. Validate slow-motion power-up events against mode milestones and score (FE-001)
    const slowMoCheck = validateSlowMotionTranscript(
      input.mode,
      authoritativeScore,
      safeElapsedMs,
      input.slowMotionEvents
    );
    if (!slowMoCheck.valid) {
      reasonCodes.push(...slowMoCheck.reasonCodes);
    }

    // 2e. FE-042.10 / AT-042-007: Reject client-forged consecutive streak bonus or streak counts
    const forgedStreakReasons: string[] = [];
    if (
      typeof input.claimedConsecutiveBonus === 'number' &&
      Math.round(input.claimedConsecutiveBonus) !== authoritativeConsecutiveBonus
    ) {
      forgedStreakReasons.push('FORGED_CONSECUTIVE_BONUS');
    }
    if (
      typeof input.claimedMaxQuadStreak === 'number' &&
      Math.round(input.claimedMaxQuadStreak) !== authoritativeMaxQuadStreak
    ) {
      forgedStreakReasons.push('FORGED_STREAK_COUNT');
    }
    if (
      typeof input.claimedMaxTripleStreak === 'number' &&
      Math.round(input.claimedMaxTripleStreak) !== authoritativeMaxTripleStreak
    ) {
      forgedStreakReasons.push('FORGED_STREAK_COUNT');
    }
    if (forgedStreakReasons.length > 0) {
      const rejected = buildRejectedResult(
        resolvedSessionId,
        safeElapsedMs,
        Array.from(new Set(forgedStreakReasons))
      );
      this.store.saveIdempotencyReceipt(idemCompositeKey, rejected, nowMs);
      return rejected;
    }

    // 3. Detect client score, line, or level tampering against authoritative server replay
    if (input.claimedScore !== authoritativeScore) {
      reasonCodes.push('SCORE_MISMATCH_DETECTED');
    }
    if (input.claimedLines !== authoritativeLines) {
      reasonCodes.push('LINES_MISMATCH_DETECTED');
    }
    if (typeof input.claimedLevel === 'number' && input.claimedLevel !== authoritativeLevel) {
      reasonCodes.push('LEVEL_MISMATCH_DETECTED');
    }

    // 4. Mode eligibility & timing plausibility bounds
    if (input.mode === 'zen') {
      reasonCodes.push('ZEN_MODE_NON_COMPETITIVE');
    }

    if (input.mode === 'sprint' && authoritativeLines >= 40) {
      if (safeElapsedMs < 12000) {
        reasonCodes.push('IMPLAUSIBLE_SPRINT_TIME');
      }
    }

    if (input.mode === 'ultra' && safeElapsedMs > 135000) {
      reasonCodes.push('ULTRA_DURATION_EXCEEDED');
    }

    if (authoritativeLines >= 10 && safeElapsedMs > 0 && safeElapsedMs / authoritativeLines < 180) {
      reasonCodes.push('IMPLAUSIBLE_CLEAR_RATE');
    }

    if (activeSession) {
      const serverElapsed = nowMs - activeSession.startedAtMs;
      // Client elapsed time cannot meaningfully exceed wall-clock time since session start (+10s clock skew grace)
      if (safeElapsedMs > serverElapsed + 10000) {
        reasonCodes.push('ELAPSED_EXCEEDS_WALL_CLOCK');
      }
    }

    const isVerified = reasonCodes.length === 0 && replayVerified && isRankedMode && !isOfflineFallback;
    const validationStatus: 'verified' | 'flagged' = isVerified ? 'verified' : 'flagged';

    const resolvedRulesetVersion =
      activeSession?.rulesetVersion || V27_RULESET_VERSIONS.rulesetVersion;
    const resolvedScoringConfigVersion =
      activeSession?.scoringConfigVersion || V27_RULESET_VERSIONS.scoringConfigVersion;
    const resolvedBoostConfigVersion =
      activeSession?.boostConfigVersion || V27_RULESET_VERSIONS.boostConfigVersion;
    const resolvedRescueBrickConfigVersion =
      activeSession?.rescueBrickConfigVersion || V27_RULESET_VERSIONS.rescueBrickConfigVersion;

    const verificationSignature = isVerified
      ? signVerificationReceipt({
          userId: input.userId,
          sessionId: resolvedSessionId,
          mode: input.mode,
          verifiedScore: authoritativeScore,
          lines: authoritativeLines,
          elapsedMs: safeElapsedMs,
          rulesetVersion: resolvedRulesetVersion,
        })
      : 'flagged_unverified';

    const serverElapsedMs = activeSession ? Math.max(0, nowMs - activeSession.startedAtMs) : 0;
    const ultraObjectiveCompleted =
      input.mode === 'ultra' && safeElapsedMs >= 119_500 && serverElapsedMs >= 115_000;
    const terminalReason: 'top_out' | 'sprint_complete' | 'ultra_timeout' | 'none' =
      replaySprintComplete
        ? 'sprint_complete'
        : ultraObjectiveCompleted
        ? 'ultra_timeout'
        : replayTopOutDetected
        ? 'top_out'
        : 'none';
    const terminalStateVerified = terminalReason !== 'none';

    const result: VerificationResult = {
      accepted: true,
      validationStatus,
      verifiedScore: authoritativeScore,
      baseScore: authoritativeBaseScore,
      consecutiveBonusTotal: authoritativeConsecutiveBonus,
      maxQuadStreak: authoritativeMaxQuadStreak,
      maxTripleStreak: authoritativeMaxTripleStreak,
      rescueBricksUsed: authoritativeRescueBricksUsed,
      lines: authoritativeLines,
      level: authoritativeLevel,
      elapsedMs: safeElapsedMs,
      sessionId: resolvedSessionId,
      rulesetVersion: resolvedRulesetVersion,
      scoringConfigVersion: resolvedScoringConfigVersion,
      boostConfigVersion: resolvedBoostConfigVersion,
      rescueBrickConfigVersion: resolvedRescueBrickConfigVersion,
      reasonCodes,
      verificationSignature,
      replayVerified,
      revived: serverRevived,
      reviveCount: serverReviveCount,
      ...(serverReviveTxId ? { reviveTransactionId: serverReviveTxId } : {}),
      slowMotionEvents: slowMoCheck.sanitized,
      boostEvents: boostCheck.sanitized,
      rescueBrickEvents: input.rescueBrickEvents ?? [],
      quads: authoritativeQuads,
      tSpins: authoritativeTSpins,
      maxCombo: authoritativeMaxCombo,
      piecesProcessed: authoritativePiecesProcessed,
      terminalStateVerified,
      terminalReason,
      wallClockMs: serverElapsedMs,
    };

    this.store.saveIdempotencyReceipt(idemCompositeKey, result, nowMs);
    return result;
  }
}

export const sessionManager = new CompetitiveSessionManager();
