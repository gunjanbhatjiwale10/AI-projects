/**
 * Blocato® Arcade - Server-Side Competitive Session & Seeded Replay Anti-Cheat Engine
 * (US-013, US-014, SEC-004, SEC-005, FR-045)
 * Issues single-use session nonces + deterministic 32-bit 7-bag seeds, simulates seeded
 * piece-lock placements on a 24x10 guideline matrix, recomputes exact line-wipe (1x-4x)
 * scores, validates timing bounds, enforces idempotency, and signs verification receipts.
 */

import crypto from 'node:crypto';
import {
  BagRandomizer,
  calculateScore,
  clearLinesFromMatrix,
  createEmptyBoard,
  findCompletedLines,
  isTSpinMove,
  isValidPosition,
  lockPieceToMatrix,
} from '../utils/tetrisLogic.ts';
import type { GameMode, Rotation, TetrominoType } from '../types/tetris.ts';
import { resolveSessionSigningSecret } from './security.ts';

export const RULESET_VERSION = 'line-wipe-v1';
export const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
export const MAX_ACTIVE_SESSIONS = 2000;
export const MAX_IDEMPOTENCY_ENTRIES = 2000;
export const MAX_REPLAY_PLACEMENTS = 6000;

const VALID_PIECE_TYPES = new Set<TetrominoType>(['I', 'J', 'L', 'O', 'S', 'T', 'Z']);
const VALID_ROTATIONS = new Set<Rotation>([0, 1, 2, 3]);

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
}

export interface CompetitiveSession {
  sessionId: string;
  nonce: string;
  seed: number;
  userId: string;
  mode: GameMode;
  rulesetVersion: string;
  startedAtMs: number;
  expiresAtMs: number;
  consumed: boolean;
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
  isVictory?: boolean;
  offlineFallback?: boolean;
}

export interface VerificationResult {
  accepted: boolean;
  validationStatus: 'verified' | 'flagged' | 'rejected';
  verifiedScore: number;
  lines: number;
  level: number;
  elapsedMs: number;
  sessionId: string;
  rulesetVersion: string;
  reasonCodes: string[];
  verificationSignature: string;
  replayVerified?: boolean;
  replayedIdempotency?: boolean;
}

export interface ReplaySimulationResult {
  valid: boolean;
  score: number;
  lines: number;
  level: number;
  piecesProcessed: number;
  reasonCodes: string[];
}

const SIGNING_SECRET = resolveSessionSigningSecret();

export function signVerificationReceipt(payload: {
  userId: string;
  sessionId: string;
  mode: GameMode;
  verifiedScore: number;
  lines: number;
  elapsedMs: number;
  rulesetVersion: string;
}): string {
  const canonical = [
    payload.userId,
    payload.sessionId,
    payload.mode,
    payload.verifiedScore,
    payload.lines,
    payload.elapsedMs,
    payload.rulesetVersion,
  ].join('|');

  return crypto
    .createHmac('sha256', SIGNING_SECRET)
    .update(canonical)
    .digest('hex');
}

/**
 * Deterministic server-side board replay against a server-issued 7-bag seed (SEC-005).
 * Validates piece sequence, hold-slot transitions, matrix collision & grounding legality,
 * 3-corner T-Spin claims, line clears, combo, B2B, and line-wipe-only scoring (1x-4x).
 */
export function replaySeededPlacements(
  seed: number,
  mode: GameMode,
  placements: PiecePlacement[]
): ReplaySimulationResult {
  if (!Array.isArray(placements)) {
    return {
      valid: false,
      score: 0,
      lines: 0,
      level: 1,
      piecesProcessed: 0,
      reasonCodes: ['INVALID_PLACEMENTS_PAYLOAD'],
    };
  }

  if (placements.length > MAX_REPLAY_PLACEMENTS) {
    return {
      valid: false,
      score: 0,
      lines: 0,
      level: 1,
      piecesProcessed: 0,
      reasonCodes: ['PLACEMENTS_LIMIT_EXCEEDED'],
    };
  }

  const bag = new BagRandomizer(seed);
  let board = createEmptyBoard();
  let activeType: TetrominoType = bag.next();
  let holdType: TetrominoType | null = null;

  let score = 0;
  let totalLines = 0;
  let level = 1;
  let combo = -1;
  let backToBack = false;
  let prevElapsed = -1;

  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    if (
      !p ||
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
        lines: totalLines,
        level,
        piecesProcessed: i,
        reasonCodes: ['MALFORMED_PLACEMENT_EVENT'],
      };
    }

    if (p.elapsedMs < prevElapsed) {
      return {
        valid: false,
        score,
        lines: totalLines,
        level,
        piecesProcessed: i,
        reasonCodes: ['NON_MONOTONIC_PLACEMENT_TIMESTAMPS'],
      };
    }
    prevElapsed = p.elapsedMs;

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
        lines: totalLines,
        level,
        piecesProcessed: i,
        reasonCodes: ['FORGED_TSPIN_CLAIMED'],
      };
    }

    board = lockPieceToMatrix(board, activePieceObj);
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

    score += points;
    totalLines += linesCount;
    level = mode === 'zen' ? 1 : Math.floor(totalLines / 10) + 1;
    combo = newCombo;
    backToBack = linesCount > 0 ? isB2B : backToBack;

    if (linesCount > 0) {
      board = clearLinesFromMatrix(board, completedLines);
    }

    activeType = bag.next();
  }

  return {
    valid: true,
    score,
    lines: totalLines,
    level,
    piecesProcessed: placements.length,
    reasonCodes: [],
  };
}

/**
 * Deterministic server-side line-wipe score recomputation matching src/utils/tetrisLogic.ts.
 * Zero points for piece drops or locks without line clears.
 */
export function recomputeScoreFromEvents(
  events: ClearEvent[],
  mode: GameMode
): {
  score: number;
  lines: number;
  level: number;
  validSequence: boolean;
  reasonCodes: string[];
} {
  let score = 0;
  let totalLines = 0;
  let level = 1;
  let combo = -1;
  let backToBack = false;
  let prevElapsed = -1;
  const reasonCodes: string[] = [];

  if (!Array.isArray(events)) {
    return { score: 0, lines: 0, level: 1, validSequence: false, reasonCodes: ['INVALID_EVENTS_PAYLOAD'] };
  }

  if (events.length > 5000) {
    return { score: 0, lines: 0, level: 1, validSequence: false, reasonCodes: ['EVENTS_LIMIT_EXCEEDED'] };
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
      return { score, lines: totalLines, level, validSequence: false, reasonCodes };
    }

    if (ev.elapsedMs < prevElapsed) {
      reasonCodes.push('NON_MONOTONIC_EVENT_TIMESTAMPS');
      return { score, lines: totalLines, level, validSequence: false, reasonCodes };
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

    score += points;
    totalLines += ev.linesCleared;
    level = mode === 'zen' ? 1 : Math.floor(totalLines / 10) + 1;
    combo = newCombo;
    backToBack = isB2B;
  }

  return {
    score,
    lines: totalLines,
    level,
    validSequence: true,
    reasonCodes,
  };
}

export class CompetitiveSessionManager {
  private sessions = new Map<string, CompetitiveSession>();
  private idempotencyStore = new Map<string, VerificationResult>();

  private pruneOldSessions(now: number): void {
    if (this.sessions.size <= MAX_ACTIVE_SESSIONS) return;
    for (const [id, session] of this.sessions.entries()) {
      if (session.consumed || session.expiresAtMs < now) {
        this.sessions.delete(id);
      }
      if (this.sessions.size <= MAX_ACTIVE_SESSIONS * 0.75) break;
    }
  }

  private pruneIdempotency(): void {
    if (this.idempotencyStore.size <= MAX_IDEMPOTENCY_ENTRIES) return;
    const removeCount = Math.floor(MAX_IDEMPOTENCY_ENTRIES * 0.25);
    let removed = 0;
    for (const key of this.idempotencyStore.keys()) {
      this.idempotencyStore.delete(key);
      removed++;
      if (removed >= removeCount) break;
    }
  }

  startSession(userId: string, mode: GameMode, nowMs: number = Date.now()): CompetitiveSession {
    this.pruneOldSessions(nowMs);
    const sessionId = `sess_${crypto.randomBytes(12).toString('hex')}`;
    const nonce = crypto.randomBytes(16).toString('hex');
    const seed = crypto.randomInt(1, 0xffffffff);

    const session: CompetitiveSession = {
      sessionId,
      nonce,
      seed,
      userId,
      mode,
      rulesetVersion: RULESET_VERSION,
      startedAtMs: nowMs,
      expiresAtMs: nowMs + SESSION_TTL_MS,
      consumed: false,
    };

    this.sessions.set(sessionId, session);
    return session;
  }

  verifySubmission(input: VerifyRunInput, nowMs: number = Date.now()): VerificationResult {
    const idemCompositeKey = `${input.userId}:${input.idempotencyKey}`;
    const cached = this.idempotencyStore.get(idemCompositeKey);
    if (cached) {
      return { ...cached, replayedIdempotency: true };
    }

    const reasonCodes: string[] = [];
    const safeElapsedMs = Math.max(0, Math.min(86400000, Math.round(input.elapsedMs || 0)));

    // 1. Validate session nonce unless explicitly submitted as an offline fallback
    let activeSession: CompetitiveSession | undefined;
    let resolvedSessionId = input.sessionId || `off_${crypto.randomBytes(10).toString('hex')}`;

    if (input.sessionId && !input.offlineFallback) {
      activeSession = this.sessions.get(input.sessionId);
      if (!activeSession) {
        return {
          accepted: false,
          validationStatus: 'rejected',
          verifiedScore: 0,
          lines: 0,
          level: 1,
          elapsedMs: safeElapsedMs,
          sessionId: resolvedSessionId,
          rulesetVersion: RULESET_VERSION,
          reasonCodes: ['SESSION_NOT_FOUND'],
          verificationSignature: 'rejected',
        };
      }
      if (activeSession.userId !== input.userId) {
        return {
          accepted: false,
          validationStatus: 'rejected',
          verifiedScore: 0,
          lines: 0,
          level: 1,
          elapsedMs: safeElapsedMs,
          sessionId: resolvedSessionId,
          rulesetVersion: RULESET_VERSION,
          reasonCodes: ['SESSION_OWNER_MISMATCH'],
          verificationSignature: 'rejected',
        };
      }
      if (activeSession.nonce !== input.nonce) {
        return {
          accepted: false,
          validationStatus: 'rejected',
          verifiedScore: 0,
          lines: 0,
          level: 1,
          elapsedMs: safeElapsedMs,
          sessionId: resolvedSessionId,
          rulesetVersion: RULESET_VERSION,
          reasonCodes: ['INVALID_SESSION_NONCE'],
          verificationSignature: 'rejected',
        };
      }
      if (activeSession.consumed) {
        return {
          accepted: false,
          validationStatus: 'rejected',
          verifiedScore: 0,
          lines: 0,
          level: 1,
          elapsedMs: safeElapsedMs,
          sessionId: resolvedSessionId,
          rulesetVersion: RULESET_VERSION,
          reasonCodes: ['SESSION_ALREADY_CONSUMED'],
          verificationSignature: 'rejected',
        };
      }
      if (nowMs > activeSession.expiresAtMs) {
        return {
          accepted: false,
          validationStatus: 'rejected',
          verifiedScore: 0,
          lines: 0,
          level: 1,
          elapsedMs: safeElapsedMs,
          sessionId: resolvedSessionId,
          rulesetVersion: RULESET_VERSION,
          reasonCodes: ['SESSION_EXPIRED'],
          verificationSignature: 'rejected',
        };
      }
      if (activeSession.mode !== input.mode) {
        return {
          accepted: false,
          validationStatus: 'rejected',
          verifiedScore: 0,
          lines: 0,
          level: 1,
          elapsedMs: safeElapsedMs,
          sessionId: resolvedSessionId,
          rulesetVersion: RULESET_VERSION,
          reasonCodes: ['SESSION_MODE_MISMATCH'],
          verificationSignature: 'rejected',
        };
      }

      // Consume single-use session immediately
      activeSession.consumed = true;
      resolvedSessionId = activeSession.sessionId;
    } else {
      reasonCodes.push('OFFLINE_UNVERIFIED_SESSION');
    }

    // 2. Recompute score deterministically from line-wipe clear events
    const recomputed = recomputeScoreFromEvents(input.events, input.mode);
    if (!recomputed.validSequence) {
      return {
        accepted: false,
        validationStatus: 'rejected',
        verifiedScore: 0,
        lines: 0,
        level: 1,
        elapsedMs: safeElapsedMs,
        sessionId: resolvedSessionId,
        rulesetVersion: RULESET_VERSION,
        reasonCodes: [...reasonCodes, ...recomputed.reasonCodes],
        verificationSignature: 'rejected',
      };
    }

    let authoritativeScore = recomputed.score;
    let authoritativeLines = recomputed.lines;
    let authoritativeLevel = recomputed.level;
    let replayVerified = false;

    // 2b. Deterministic seeded board replay verification when placements transcript is supplied (SEC-005)
    if (activeSession && Array.isArray(input.placements) && input.placements.length > 0) {
      const replay = replaySeededPlacements(activeSession.seed, input.mode, input.placements);
      if (!replay.valid) {
        reasonCodes.push(...replay.reasonCodes);
      } else {
        replayVerified = true;
        authoritativeScore = replay.score;
        authoritativeLines = replay.lines;
        authoritativeLevel = replay.level;

        if (replay.score !== recomputed.score) {
          reasonCodes.push('REPLAY_SCORE_MISMATCH');
        }
        if (replay.lines !== recomputed.lines) {
          reasonCodes.push('REPLAY_LINES_MISMATCH');
        }
      }
    }

    // 3. Detect client score or line tampering
    if (input.claimedScore !== authoritativeScore) {
      reasonCodes.push('SCORE_MISMATCH_DETECTED');
    }
    if (input.claimedLines !== authoritativeLines) {
      reasonCodes.push('LINES_MISMATCH_DETECTED');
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

    const isVerified = reasonCodes.length === 0;
    const validationStatus: 'verified' | 'flagged' = isVerified ? 'verified' : 'flagged';

    const verificationSignature = isVerified
      ? signVerificationReceipt({
          userId: input.userId,
          sessionId: resolvedSessionId,
          mode: input.mode,
          verifiedScore: authoritativeScore,
          lines: authoritativeLines,
          elapsedMs: safeElapsedMs,
          rulesetVersion: RULESET_VERSION,
        })
      : 'flagged_unverified';

    const result: VerificationResult = {
      accepted: true,
      validationStatus,
      verifiedScore: authoritativeScore,
      lines: authoritativeLines,
      level: authoritativeLevel,
      elapsedMs: safeElapsedMs,
      sessionId: resolvedSessionId,
      rulesetVersion: RULESET_VERSION,
      reasonCodes,
      verificationSignature,
      replayVerified,
    };

    this.pruneIdempotency();
    this.idempotencyStore.set(idemCompositeKey, result);
    return result;
  }
}

export const sessionManager = new CompetitiveSessionManager();
