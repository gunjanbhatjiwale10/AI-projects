/**
 * Blocato® Arcade - Local & Legacy Score Leaderboard System (US-016)
 * Clearly separates Sample/Demo Hall of Fame entries from Local/Unverified and Verified records,
 * mirrors writes to IndexedDB, and preserves JSON export/import.
 */

import { GameMode, ScoreEntry, ScoreValidationStatus } from '../types/tetris';
import { getUserProfile } from './avatars';
import { idbBulkPutScores, idbPutScore } from '../storage/indexedDb';

const STORAGE_KEY = 'tetris_arcade_scores_v1';
const PLAYER_NAME_KEY = 'tetris_arcade_saved_player_name';

export const DEFAULT_SCORES: ScoreEntry[] = [
  // Marathon Sample Hall of Fame
  {
    id: 'hall-1',
    playerName: 'Alexey P.',
    score: 348500,
    lines: 142,
    level: 15,
    mode: 'marathon',
    timeMs: 485000,
    date: '2026-10-18',
    avatar: 'preset:champion',
    isSample: true,
    validationStatus: 'sample_demo',
  },
  {
    id: 'hall-2',
    playerName: 'MatrixKing',
    score: 215400,
    lines: 98,
    level: 10,
    mode: 'marathon',
    timeMs: 342000,
    date: '2026-10-20',
    avatar: 'preset:cyborg',
    isSample: true,
    validationStatus: 'sample_demo',
  },
  {
    id: 'hall-3',
    playerName: 'Vortex_99',
    score: 168200,
    lines: 82,
    level: 9,
    mode: 'marathon',
    timeMs: 298000,
    date: '2026-10-21',
    avatar: 'preset:wizard',
    isSample: true,
    validationStatus: 'sample_demo',
  },
  {
    id: 'hall-4',
    playerName: 'TetraMaster',
    score: 112000,
    lines: 64,
    level: 7,
    mode: 'marathon',
    timeMs: 210000,
    date: '2026-10-22',
    avatar: 'preset:ninja',
    isSample: true,
    validationStatus: 'sample_demo',
  },
  {
    id: 'hall-5',
    playerName: 'NeonRider',
    score: 75400,
    lines: 45,
    level: 5,
    mode: 'marathon',
    timeMs: 160000,
    date: '2026-10-23',
    avatar: 'preset:robot',
    isSample: true,
    validationStatus: 'sample_demo',
  },

  // Sprint (40 Lines) Sample Hall of Fame - sorted by fastest time
  {
    id: 'sprint-1',
    playerName: 'HyperSpeed',
    score: 52400,
    lines: 40,
    level: 4,
    mode: 'sprint',
    timeMs: 48250,
    date: '2026-10-19',
    avatar: 'preset:alien',
    isSample: true,
    validationStatus: 'sample_demo',
  },
  {
    id: 'sprint-2',
    playerName: 'DashPulse',
    score: 46800,
    lines: 40,
    level: 4,
    mode: 'sprint',
    timeMs: 62410,
    date: '2026-10-22',
    avatar: 'preset:cat',
    isSample: true,
    validationStatus: 'sample_demo',
  },
  {
    id: 'sprint-3',
    playerName: 'PixelFox',
    score: 41200,
    lines: 40,
    level: 4,
    mode: 'sprint',
    timeMs: 78900,
    date: '2026-10-23',
    avatar: 'preset:skull',
    isSample: true,
    validationStatus: 'sample_demo',
  },

  // Ultra (2 Min) Sample Hall of Fame
  {
    id: 'ultra-1',
    playerName: 'ScoreBurst',
    score: 84600,
    lines: 58,
    level: 6,
    mode: 'ultra',
    timeMs: 120000,
    date: '2026-10-21',
    avatar: 'preset:champion',
    isSample: true,
    validationStatus: 'sample_demo',
  },
  {
    id: 'ultra-2',
    playerName: 'RetroWave',
    score: 61200,
    lines: 44,
    level: 5,
    mode: 'ultra',
    timeMs: 120000,
    date: '2026-10-23',
    avatar: 'preset:robot',
    isSample: true,
    validationStatus: 'sample_demo',
  },
];

const SAMPLE_IDS = new Set(DEFAULT_SCORES.map((s) => s.id));

function normalizeScoreEntry(item: ScoreEntry, idx: number): ScoreEntry {
  const presets = [
    'preset:ninja',
    'preset:robot',
    'preset:champion',
    'preset:wizard',
    'preset:cyborg',
    'preset:alien',
    'preset:cat',
    'preset:skull',
  ];
  const isSample = Boolean(item.isSample || SAMPLE_IDS.has(item.id));
  const validationStatus: ScoreValidationStatus =
    item.validationStatus ||
    (isSample ? 'sample_demo' : 'local_unverified');

  return {
    ...item,
    isSample,
    validationStatus,
    avatar:
      item.avatar ||
      (item.isLocalPlayer ? getUserProfile().avatar : presets[idx % presets.length]),
  };
}

export function getStoredScores(): ScoreEntry[] {
  if (typeof window === 'undefined') return DEFAULT_SCORES;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_SCORES));
      return DEFAULT_SCORES;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_SCORES;
    return parsed.map((item, idx) => normalizeScoreEntry(item, idx));
  } catch {
    return DEFAULT_SCORES;
  }
}

export function getLocalPlayerScoresOnly(): ScoreEntry[] {
  return getStoredScores().filter((s) => s.isLocalPlayer && !s.isSample);
}

export function getScoresByMode(mode?: GameMode): ScoreEntry[] {
  const scores = getStoredScores();
  const filtered = mode ? scores.filter((s) => s.mode === mode) : [...scores];

  // For sprint mode, sort primarily by fastest timeMs asc for 40+ line clears, then score desc
  if (mode === 'sprint') {
    return filtered.sort((a, b) => {
      const aComplete = a.lines >= 40;
      const bComplete = b.lines >= 40;
      if (aComplete && bComplete) {
        if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
        return b.score - a.score;
      }
      if (aComplete !== bComplete) return aComplete ? -1 : 1;
      return b.score - a.score;
    });
  }

  // For others, sort by highest score desc
  return filtered.sort((a, b) => b.score - a.score);
}

export function saveScoreEntry(entry: Omit<ScoreEntry, 'id'>): ScoreEntry {
  const scores = getStoredScores();
  const currentProfile = getUserProfile();
  const newEntry: ScoreEntry = {
    ...entry,
    avatar: entry.avatar || currentProfile.avatar || 'preset:ninja',
    id: `score-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    isLocalPlayer: true,
    isSample: false,
    validationStatus: entry.validationStatus || 'local_unverified',
  };

  scores.push(newEntry);
  if (typeof window !== 'undefined') {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(scores));
    void idbPutScore(newEntry);
  }
  return newEntry;
}

export function updateLocalScoreVerificationStatus(
  scoreId: string,
  validationStatus: ScoreValidationStatus,
  reasonCodes?: string[]
): void {
  if (typeof window === 'undefined') return;
  try {
    const scores = getStoredScores();
    const updated = scores.map((entry) =>
      entry.id === scoreId
        ? {
            ...entry,
            validationStatus,
            reasonCodes: reasonCodes ?? entry.reasonCodes,
          }
        : entry
    );
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    const target = updated.find((s) => s.id === scoreId);
    if (target) {
      void idbPutScore(target);
    }
  } catch {
    // ignore
  }
}

export function checkIsHighScore(score: number, mode: GameMode): boolean {
  if (score <= 0) return false;
  const list = getScoresByMode(mode);
  if (list.length < 10) return true;
  return score > list[list.length - 1].score;
}

export function getSavedPlayerName(): string {
  if (typeof window === 'undefined') return 'Player 1';
  return localStorage.getItem(PLAYER_NAME_KEY) || 'Player 1';
}

export function setSavedPlayerName(name: string): void {
  if (typeof window !== 'undefined') {
    localStorage.setItem(PLAYER_NAME_KEY, name.trim() || 'Player 1');
  }
}

export function resetScoresToDefault(): void {
  if (typeof window !== 'undefined') {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_SCORES));
    void idbBulkPutScores(DEFAULT_SCORES);
  }
}

export function clearAllScores(): void {
  if (typeof window !== 'undefined') {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([]));
  }
}

export function exportScoresAsJSON(): string {
  const scores = getStoredScores();
  return JSON.stringify(scores, null, 2);
}

export function importScoresFromJSON(jsonString: string): boolean {
  try {
    const data = JSON.parse(jsonString);
    if (!Array.isArray(data)) return false;
    // Imported JSON scores are strictly classified as local_unverified (never promoted to official verified)
    const sanitized = data.map((item, idx) => {
      const normalized = normalizeScoreEntry(item, idx);
      return {
        ...normalized,
        validationStatus: normalized.isSample ? ('sample_demo' as const) : ('local_unverified' as const),
      };
    });
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
      void idbBulkPutScores(sanitized);
    }
    return true;
  } catch {
    return false;
  }
}
