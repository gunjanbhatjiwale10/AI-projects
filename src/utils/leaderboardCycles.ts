/**
 * Blocato® Arcade - Competitive Leaderboard Cycles (Phase 5) & Personal-Best Ghost Engine (FE-014)
 *
 * - Deterministic UTC cycle boundaries for All-Time, Weekly (ISO Monday 00:00 UTC), and Monthly (1st 00:00 UTC).
 * - Deterministic personal-best ghost checkpoint extraction and real-time pace interpolation
 *   that never alters gameplay physics or ranked scoring.
 */

import type { GameMode } from '../types/tetris';
import type { PiecePlacement } from '../server/antiCheat';

// ============================================================================
// Phase 5: Competitive Leaderboard Cycles (UTC)
// ============================================================================

export type LeaderboardCycle = 'all_time' | 'weekly' | 'monthly';

export interface LeaderboardCycleWindow {
  cycle: LeaderboardCycle;
  timezone: 'UTC';
  label: string;
  startMs: number | null;
  endMs: number | null;
  resetLabel: string;
}

/**
 * Computes exact UTC start/end timestamps for All-Time, Weekly (Monday 00:00 UTC), or Monthly (1st 00:00 UTC).
 */
export function getLeaderboardCycleWindow(
  cycle: LeaderboardCycle,
  nowMs: number = Date.now()
): LeaderboardCycleWindow {
  if (cycle === 'all_time') {
    return {
      cycle: 'all_time',
      timezone: 'UTC',
      label: 'All-Time',
      startMs: null,
      endMs: null,
      resetLabel: 'Permanent verified rankings',
    };
  }

  const now = new Date(nowMs);
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const date = now.getUTCDate();

  if (cycle === 'monthly') {
    const startMs = Date.UTC(year, month, 1, 0, 0, 0, 0);
    const endMs = Date.UTC(year, month + 1, 1, 0, 0, 0, 0);
    const monthStr = `${year}-${String(month + 1).padStart(2, '0')}`;
    const nextMonthDate = new Date(endMs).toISOString().slice(0, 10);
    return {
      cycle: 'monthly',
      timezone: 'UTC',
      label: `Monthly (${monthStr} UTC)`,
      startMs,
      endMs,
      resetLabel: `Resets ${nextMonthDate} 00:00 UTC`,
    };
  }

  // Weekly: ISO week starting Monday 00:00 UTC
  const dayOfWeek = now.getUTCDay(); // 0 = Sun, 1 = Mon, ... 6 = Sat
  const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const startMs = Date.UTC(year, month, date - daysSinceMonday, 0, 0, 0, 0);
  const endMs = startMs + 7 * 24 * 60 * 60 * 1000;
  const startIso = new Date(startMs).toISOString().slice(0, 10);
  const endIso = new Date(endMs).toISOString().slice(0, 10);
  return {
    cycle: 'weekly',
    timezone: 'UTC',
    label: `Weekly (${startIso} UTC)`,
    startMs,
    endMs,
    resetLabel: `Resets ${endIso} 00:00 UTC`,
  };
}

export function isTimestampInCycle(
  timestampMs: number,
  window: LeaderboardCycleWindow
): boolean {
  if (window.startMs === null || window.endMs === null) return true;
  return timestampMs >= window.startMs && timestampMs < window.endMs;
}

// ============================================================================
// FE-014: Deterministic Personal-Best Ghost Recording & Pace Delta
// ============================================================================

export interface GhostCheckpoint {
  elapsedMs: number;
  pieces: number;
  lines: number;
  score: number;
}

export interface PersonalBestGhostRecord {
  mode: GameMode;
  sessionId: string;
  verified: boolean;
  finalScore: number;
  finalLines: number;
  finalElapsedMs: number;
  recordedAtMs: number;
  checkpoints: GhostCheckpoint[];
}

export interface GhostPaceComparison {
  hasGhost: boolean;
  ghostMode: GameMode;
  ghostFinalScore: number;
  ghostFinalElapsedMs: number;
  ghostExpectedLines: number;
  ghostExpectedScore: number;
  ghostExpectedPieces: number;
  linesDelta: number;
  scoreDelta: number;
  status: 'ahead' | 'tied' | 'behind';
  summaryLabel: string;
}

/**
 * Extracts a compact, deterministic checkpoint timeline (up to 60 checkpoints) from a completed run.
 * Used strictly for read-only ghost comparison (FE-014); never alters physics or scoring.
 */
export function buildGhostCheckpointsFromRun(params: {
  placements: readonly PiecePlacement[];
  finalScore: number;
  finalLines: number;
  finalElapsedMs: number;
}): GhostCheckpoint[] {
  const { placements, finalScore, finalLines, finalElapsedMs } = params;
  const safeDuration = Math.max(1000, Math.round(finalElapsedMs));
  const totalPieces = Math.max(1, placements.length);

  if (placements.length === 0) {
    return [
      { elapsedMs: 0, pieces: 0, lines: 0, score: 0 },
      { elapsedMs: safeDuration, pieces: 0, lines: finalLines, score: finalScore },
    ];
  }

  const maxPoints = 48;
  const step = Math.max(1, Math.ceil(placements.length / maxPoints));
  const checkpoints: GhostCheckpoint[] = [{ elapsedMs: 0, pieces: 0, lines: 0, score: 0 }];

  for (let i = 0; i < placements.length; i += step) {
    const p = placements[i];
    const progress = (i + 1) / totalPieces;
    checkpoints.push({
      elapsedMs: Math.max(0, Math.min(safeDuration, Math.round(p.elapsedMs))),
      pieces: i + 1,
      lines: Math.round(finalLines * progress),
      score: Math.round(finalScore * progress),
    });
  }

  const last = checkpoints[checkpoints.length - 1];
  if (last.elapsedMs !== safeDuration || last.pieces !== totalPieces) {
    checkpoints.push({
      elapsedMs: safeDuration,
      pieces: totalPieces,
      lines: finalLines,
      score: finalScore,
    });
  }

  return checkpoints;
}

/**
 * Deterministically evaluates how the player's current live run compares against their
 * recorded personal-best ghost at the exact same `currentElapsedMs`.
 */
export function evaluateGhostPaceDelta(params: {
  ghost: PersonalBestGhostRecord | null;
  currentElapsedMs: number;
  currentLines: number;
  currentScore: number;
}): GhostPaceComparison | null {
  const { ghost, currentElapsedMs, currentLines, currentScore } = params;
  if (!ghost || ghost.checkpoints.length === 0) return null;

  const t = Math.max(0, currentElapsedMs);
  const cps = ghost.checkpoints;

  let prev = cps[0];
  let next = cps[cps.length - 1];
  for (let i = 0; i < cps.length; i++) {
    if (cps[i].elapsedMs <= t) {
      prev = cps[i];
    }
    if (cps[i].elapsedMs >= t) {
      next = cps[i];
      break;
    }
  }

  const span = Math.max(1, next.elapsedMs - prev.elapsedMs);
  const ratio =
    t >= next.elapsedMs
      ? 1
      : t <= prev.elapsedMs
      ? 0
      : Math.max(0, Math.min(1, (t - prev.elapsedMs) / span));

  const ghostExpectedLines = Math.round(prev.lines + (next.lines - prev.lines) * ratio);
  const ghostExpectedScore = Math.round(prev.score + (next.score - prev.score) * ratio);
  const ghostExpectedPieces = Math.round(prev.pieces + (next.pieces - prev.pieces) * ratio);

  const linesDelta = currentLines - ghostExpectedLines;
  const scoreDelta = currentScore - ghostExpectedScore;

  // Sprint primary metric is lines pace toward 40L; Marathon/Ultra primary metric is score pace
  const primaryDelta = ghost.mode === 'sprint' ? linesDelta : scoreDelta;
  const status: 'ahead' | 'tied' | 'behind' =
    primaryDelta > 0 ? 'ahead' : primaryDelta < 0 ? 'behind' : 'tied';

  const summaryLabel =
    ghost.mode === 'sprint'
      ? linesDelta > 0
        ? `PB Ghost: +${linesDelta}L ahead`
        : linesDelta < 0
        ? `PB Ghost: ${linesDelta}L behind`
        : 'PB Ghost: On pace'
      : scoreDelta > 0
      ? `PB Ghost: +${scoreDelta.toLocaleString()} ahead`
      : scoreDelta < 0
      ? `PB Ghost: ${scoreDelta.toLocaleString()} behind`
      : 'PB Ghost: Even pace';

  return {
    hasGhost: true,
    ghostMode: ghost.mode,
    ghostFinalScore: ghost.finalScore,
    ghostFinalElapsedMs: ghost.finalElapsedMs,
    ghostExpectedLines,
    ghostExpectedScore,
    ghostExpectedPieces,
    linesDelta,
    scoreDelta,
    status,
    summaryLabel,
  };
}

/**
 * Determines whether a new completed run beats an existing personal best ghost record.
 * Sprint compares fastest completion time (40+ lines); Marathon/Ultra compare highest score.
 */
export function isBetterGhostRun(
  mode: GameMode,
  candidate: { score: number; lines: number; elapsedMs: number },
  existing: PersonalBestGhostRecord | null
): boolean {
  if (mode === 'zen') return false;
  if (mode === 'sprint') {
    if (candidate.lines < 40) return false;
    if (!existing) return true;
    return candidate.elapsedMs < existing.finalElapsedMs;
  }
  if (candidate.score <= 0) return false;
  if (!existing) return true;
  return candidate.score > existing.finalScore;
}
