/**
 * Blocato® Arcade - Server-Side Competitive Session & Anti-Cheat Engine (US-013, US-014)
 * Issues single-use session nonces, recomputes exact line-wipe (1x-4x) scores from
 * clear-event telemetry, validates timing bounds, enforces idempotency, and signs receipts.
 */

import crypto from 'node:crypto';
import { calculateScore } from '../utils/tetrisLogic.ts';
import type { GameMode } from '../types/tetris.ts';

export const RULESET_VERSION = 'line-wipe-v1';
export const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
export const MAX_ACTIVE_SESSIONS = 2000;
export const MAX_IDEMPOTENCY_ENTRIES = 2000;

export interface ClearEvent {
  seq: number;
  linesCleared: 1 | 2 | 3 | 4;
  isTSpin: boolean;
  elapsedMs: number;
  piecesSinceLastClear: number;
}

export interface CompetitiveSession {
  sessionId: string;
  nonce: string;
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
  replayedIdempotency?: boolean;
}

const SIGNING_SECRET =
  process.env.SESSION_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');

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

    const session: CompetitiveSession = {
      sessionId,
      nonce,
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

    // 3. Detect client score or line tampering
    if (input.claimedScore !== recomputed.score) {
      reasonCodes.push('SCORE_MISMATCH_DETECTED');
    }
    if (input.claimedLines !== recomputed.lines) {
      reasonCodes.push('LINES_MISMATCH_DETECTED');
    }

    // 4. Mode eligibility & timing plausibility bounds
    if (input.mode === 'zen') {
      reasonCodes.push('ZEN_MODE_NON_COMPETITIVE');
    }

    if (input.mode === 'sprint' && recomputed.lines >= 40) {
      if (safeElapsedMs < 12000) {
        reasonCodes.push('IMPLAUSIBLE_SPRINT_TIME');
      }
    }

    if (input.mode === 'ultra' && safeElapsedMs > 135000) {
      reasonCodes.push('ULTRA_DURATION_EXCEEDED');
    }

    if (recomputed.lines >= 10 && safeElapsedMs > 0 && safeElapsedMs / recomputed.lines < 180) {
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
          verifiedScore: recomputed.score,
          lines: recomputed.lines,
          elapsedMs: safeElapsedMs,
          rulesetVersion: RULESET_VERSION,
        })
      : 'flagged_unverified';

    const result: VerificationResult = {
      accepted: true,
      validationStatus,
      verifiedScore: recomputed.score,
      lines: recomputed.lines,
      level: recomputed.level,
      elapsedMs: safeElapsedMs,
      sessionId: resolvedSessionId,
      rulesetVersion: RULESET_VERSION,
      reasonCodes,
      verificationSignature,
    };

    this.pruneIdempotency();
    this.idempotencyStore.set(idemCompositeKey, result);
    return result;
  }
}

export const sessionManager = new CompetitiveSessionManager();
