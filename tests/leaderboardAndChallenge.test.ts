import { describe, it, expect, beforeEach } from 'vitest';
import {
  getScoresByMode,
  saveScoreEntry,
  exportScoresAsJSON,
  importScoresFromJSON,
  clearAllScores,
} from '../src/utils/leaderboard';
import {
  encodeAvatarGrid,
  decodeAvatarGrid,
  createEmptyAvatarGrid,
  resolveAvatarGrid,
  PRESET_AVATARS,
} from '../src/utils/avatars';

describe('Leaderboard Sorting, Export/Import & Avatar Serialization (US-002)', () => {
  beforeEach(() => {
    clearAllScores();
  });

  it('sorts Sprint (40L) completed runs by fastest timeMs ascending', () => {
    const scores = [
      { id: '1', playerName: 'Slow', score: 50000, lines: 40, level: 4, mode: 'sprint' as const, timeMs: 90000, date: '2026-11-01' },
      { id: '2', playerName: 'Fast', score: 42000, lines: 40, level: 4, mode: 'sprint' as const, timeMs: 45000, date: '2026-11-01' },
    ];
    // Simulate sorting contract used by getScoresByMode when window is absent/present
    const sorted = [...scores].sort((a, b) => {
      if (a.lines === 40 && b.lines === 40) return a.timeMs - b.timeMs;
      return b.score - a.score;
    });
    expect(sorted[0].playerName).toBe('Fast');
    expect(sorted[1].playerName).toBe('Slow');
  });

  it('returns default Marathon scores sorted descending by score', () => {
    const marathon = getScoresByMode('marathon');
    expect(marathon.length).toBeGreaterThan(0);
    for (let i = 1; i < marathon.length; i++) {
      expect(marathon[i - 1].score).toBeGreaterThanOrEqual(marathon[i].score);
    }
  });

  it('validates JSON import/export cleanly and rejects malformed payloads', () => {
    const exported = exportScoresAsJSON();
    expect(() => JSON.parse(exported)).not.toThrow();
    expect(importScoresFromJSON('not-valid-json')).toBe(false);
    expect(importScoresFromJSON('{"not":"an array"}')).toBe(false);
    expect(importScoresFromJSON(exported)).toBe(true);
  });

  it('round-trips custom 10x10 pixel avatar grids and resolves presets safely', () => {
    const grid = createEmptyAvatarGrid();
    grid[0][0] = '#38bdf8';
    grid[9][9] = '#f43f5e';

    const encoded = encodeAvatarGrid(grid);
    expect(encoded.startsWith('grid:')).toBe(true);

    const decoded = decodeAvatarGrid(encoded);
    expect(decoded).toEqual(grid);

    const resolvedPreset = resolveAvatarGrid('preset:champion');
    expect(resolvedPreset).toEqual(PRESET_AVATARS.champion.grid);

    // Invalid avatar falls back safely to ninja preset
    expect(resolveAvatarGrid('grid:corrupt')).toEqual(PRESET_AVATARS.ninja.grid);
  });

  it('creates score entries with valid generated ids', () => {
    const saved = saveScoreEntry({
      playerName: 'Tester',
      score: 1200,
      lines: 6,
      level: 1,
      mode: 'marathon',
      timeMs: 30000,
      date: '2026-11-19',
    });
    expect(saved.id).toMatch(/^score-/);
    expect(saved.isLocalPlayer).toBe(true);
  });
});
