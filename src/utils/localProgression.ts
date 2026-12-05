/**
 * Blocato® Arcade - Local / Guest Personal Statistics & Personal-Best Ghost Storage
 * (v2.0: FE-012 Local Guest Stats Separation, FE-014 Local PB Ghost Comparison)
 *
 * Explicitly tags local/device statistics as `authoritative: false` so UI always
 * distinguishes Verified Account Statistics from Local / Guest Device Statistics.
 */

import type { GameMode, ScoreEntry } from '../types/tetris';
import {
  isBetterGhostRun,
  type PersonalBestGhostRecord,
} from './leaderboardCycles';

export interface LocalModeStats {
  gamesPlayed: number;
  bestScore: number;
  averageScore: number;
  medianScore: number;
  totalLines: number;
  totalDurationMs: number;
  bestSprintMs: number | null;
  revivedRuns: number;
}

export interface LocalStatsSummary {
  authoritative: false;
  totalLocalGames: number;
  totalLocalLines: number;
  byMode: Record<'marathon' | 'sprint' | 'ultra' | 'zen', LocalModeStats>;
}

const LOCAL_GHOST_STORAGE_KEY = 'blocato_pb_ghosts_v2';

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function createEmptyLocalModeStats(): LocalModeStats {
  return {
    gamesPlayed: 0,
    bestScore: 0,
    averageScore: 0,
    medianScore: 0,
    totalLines: 0,
    totalDurationMs: 0,
    bestSprintMs: null,
    revivedRuns: 0,
  };
}

/**
 * Computes per-mode local / guest statistics from device scores (excluding built-in sample Hall of Fame).
 */
export function computeLocalModeStats(scores: readonly ScoreEntry[]): LocalStatsSummary {
  const playerScores = scores.filter((s) => s.isLocalPlayer && !s.isSample);
  const modes: Array<'marathon' | 'sprint' | 'ultra' | 'zen'> = ['marathon', 'sprint', 'ultra', 'zen'];
  const byMode: Record<'marathon' | 'sprint' | 'ultra' | 'zen', LocalModeStats> = {
    marathon: createEmptyLocalModeStats(),
    sprint: createEmptyLocalModeStats(),
    ultra: createEmptyLocalModeStats(),
    zen: createEmptyLocalModeStats(),
  };

  let totalLocalGames = 0;
  let totalLocalLines = 0;

  for (const mode of modes) {
    const modeRuns = playerScores.filter((s) => s.mode === mode);
    if (modeRuns.length === 0) continue;

    const scoreValues = modeRuns.map((s) => Math.max(0, Math.round(s.score || 0)));
    const totalScore = scoreValues.reduce((acc, v) => acc + v, 0);
    const totalLines = modeRuns.reduce((acc, s) => acc + Math.max(0, Math.round(s.lines || 0)), 0);
    const totalDurationMs = modeRuns.reduce((acc, s) => acc + Math.max(0, Math.round(s.timeMs || 0)), 0);
    const revivedRuns = modeRuns.filter((s) => Boolean(s.revived)).length;

    let bestSprintMs: number | null = null;
    if (mode === 'sprint') {
      const completedSprints = modeRuns.filter((s) => (s.lines || 0) >= 40 && (s.timeMs || 0) > 0);
      if (completedSprints.length > 0) {
        bestSprintMs = Math.min(...completedSprints.map((s) => s.timeMs));
      }
    }

    byMode[mode] = {
      gamesPlayed: modeRuns.length,
      bestScore: Math.max(...scoreValues),
      averageScore: Math.round(totalScore / modeRuns.length),
      medianScore: computeMedian(scoreValues),
      totalLines,
      totalDurationMs,
      bestSprintMs,
      revivedRuns,
    };

    totalLocalGames += modeRuns.length;
    totalLocalLines += totalLines;
  }

  return {
    authoritative: false,
    totalLocalGames,
    totalLocalLines,
    byMode,
  };
}

function readLocalGhostsMap(): Partial<Record<GameMode, PersonalBestGhostRecord>> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LOCAL_GHOST_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getLocalPersonalBestGhost(mode: GameMode): PersonalBestGhostRecord | null {
  if (mode === 'zen') return null;
  const map = readLocalGhostsMap();
  return map[mode] ?? null;
}

export function saveLocalPersonalBestGhostIfBetter(
  mode: GameMode,
  candidate: PersonalBestGhostRecord
): boolean {
  if (mode === 'zen') return false;
  try {
    const map = readLocalGhostsMap();
    const existing = map[mode] ?? null;
    if (
      !isBetterGhostRun(
        mode,
        {
          score: candidate.finalScore,
          lines: candidate.finalLines,
          elapsedMs: candidate.finalElapsedMs,
        },
        existing
      )
    ) {
      return false;
    }
    map[mode] = candidate;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LOCAL_GHOST_STORAGE_KEY, JSON.stringify(map));
    }
    return true;
  } catch {
    return false;
  }
}
