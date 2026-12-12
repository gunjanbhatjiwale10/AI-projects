/**
 * Blocato® Arcade - Backend-Authoritative Official Leaderboard Store (v2.4: DEV-011, BR-002, FE-034)
 *
 * Official competitive leaderboard scores are written EXCLUSIVELY by trusted backend code
 * after deterministic seeded replay verification in POST /api/sessions/verify.
 * Clients cannot write directly to official leaderboard records.
 *
 * Guarantees:
 * - Atomic lockfile-synchronized persistence surviving backend restarts and multi-instance access.
 * - Strict Zen exclusion (Zen runs are never accepted into official leaderboards).
 * - Deterministic ranking & tie-breaks (Marathon/Ultra: highest verifiedScore -> earliest createdAtMs;
 *   Sprint 40L: completed 40+ lines only, fastest elapsedMs -> highest verifiedScore -> earliest createdAtMs).
 * - Visible revived-run disclosure preserved on every ranked entry.
 * - Cycle filtering (all_time, weekly, monthly) aligned with UTC cycle windows.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { GameMode } from '../types/tetris.ts';
import {
  getLeaderboardCycleWindow,
  isTimestampInCycle,
  type LeaderboardCycle,
  type LeaderboardCycleWindow,
} from '../utils/leaderboardCycles.ts';
import { resolveDurableStorePath } from './durableStorageConfig.ts';

export type OfficialLeaderboardMode = 'marathon' | 'sprint' | 'ultra';

export interface OfficialScoreRecord {
  id: string;
  sessionId: string;
  userId: string;
  playerName: string;
  avatar: string;
  mode: OfficialLeaderboardMode;
  verifiedScore: number;
  lines: number;
  level: number;
  elapsedMs: number;
  validationStatus: 'verified';
  verificationSignature: string;
  rulesetVersion: string;
  scoringConfigVersion?: string;
  boostConfigVersion?: string;
  rescueBrickConfigVersion?: string;
  consecutiveBonusTotal?: number;
  date: string;
  createdAtMs: number;
  revived: boolean;
  reviveCount: number;
  reviveTransactionId?: string;
}

export interface OfficialLeaderboardQueryResult {
  entries: OfficialScoreRecord[];
  totalCount: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  cycle: LeaderboardCycle;
  cycleWindow: LeaderboardCycleWindow;
  generatedAtMs: number;
}

export interface SaveOfficialScoreInput {
  sessionId: string;
  userId: string;
  playerName: string;
  avatar: string;
  mode: GameMode;
  verifiedScore: number;
  lines: number;
  level: number;
  elapsedMs: number;
  verificationSignature: string;
  rulesetVersion: string;
  scoringConfigVersion?: string;
  boostConfigVersion?: string;
  rescueBrickConfigVersion?: string;
  consecutiveBonusTotal?: number;
  date: string;
  revived?: boolean;
  reviveCount?: number;
  reviveTransactionId?: string;
  createdAtMs?: number;
}

export interface DurableOfficialLeaderboardStore {
  recordVerifiedScore(input: SaveOfficialScoreInput): {
    saved: boolean;
    duplicate: boolean;
    record?: OfficialScoreRecord;
    reason?: string;
  };
  queryLeaderboard(params: {
    mode: OfficialLeaderboardMode;
    cycle?: LeaderboardCycle;
    page?: number;
    pageSize?: number;
    nowMs?: number;
  }): OfficialLeaderboardQueryResult;
  getUserVerifiedScores(userId: string): OfficialScoreRecord[];
  deleteUserScores(userId: string): number;
}

interface PersistedLeaderboardState {
  version: 1;
  scoresBySessionId: Record<string, OfficialScoreRecord>;
}

const MAX_STORED_SCORES = 5000;

function isOfficialMode(mode: GameMode): mode is OfficialLeaderboardMode {
  return mode === 'marathon' || mode === 'sprint' || mode === 'ultra';
}

function saveScoreInState(
  state: PersistedLeaderboardState,
  input: SaveOfficialScoreInput
): {
  saved: boolean;
  duplicate: boolean;
  record?: OfficialScoreRecord;
  reason?: string;
  dirty: boolean;
} {
  if (!isOfficialMode(input.mode)) {
    return { saved: false, duplicate: false, reason: 'ZEN_EXCLUDED_FROM_OFFICIAL_BOARD', dirty: false };
  }
  if (!/^[a-f0-9]{64}$/.test(input.verificationSignature)) {
    return { saved: false, duplicate: false, reason: 'INVALID_VERIFICATION_SIGNATURE', dirty: false };
  }

  const existing = state.scoresBySessionId[input.sessionId];
  if (existing) {
    return { saved: true, duplicate: true, record: existing, dirty: false };
  }

  const record: OfficialScoreRecord = {
    id: input.sessionId,
    sessionId: input.sessionId,
    userId: input.userId,
    playerName: (input.playerName || 'Arcade Player').trim().slice(0, 30) || 'Arcade Player',
    avatar: input.avatar && input.avatar.length <= 2500 ? input.avatar : 'preset:ninja',
    mode: input.mode,
    verifiedScore: Math.max(0, Math.min(50_000_000, Math.round(input.verifiedScore))),
    lines: Math.max(0, Math.min(100_000, Math.round(input.lines))),
    level: Math.max(1, Math.min(99, Math.round(input.level))),
    elapsedMs: Math.max(0, Math.min(86_400_000, Math.round(input.elapsedMs))),
    validationStatus: 'verified',
    verificationSignature: input.verificationSignature,
    rulesetVersion: input.rulesetVersion.slice(0, 32) || 'v2.7.0',
    ...(input.scoringConfigVersion
      ? { scoringConfigVersion: input.scoringConfigVersion.slice(0, 48) }
      : {}),
    ...(input.boostConfigVersion
      ? { boostConfigVersion: input.boostConfigVersion.slice(0, 48) }
      : {}),
    ...(input.rescueBrickConfigVersion
      ? { rescueBrickConfigVersion: input.rescueBrickConfigVersion.slice(0, 48) }
      : {}),
    ...(typeof input.consecutiveBonusTotal === 'number'
      ? { consecutiveBonusTotal: Math.max(0, Math.round(input.consecutiveBonusTotal)) }
      : {}),
    date: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(input.date)
      ? input.date
      : new Date(input.createdAtMs ?? Date.now()).toISOString().split('T')[0],
    createdAtMs: input.createdAtMs ?? Date.now(),
    revived: Boolean(input.revived),
    reviveCount: input.revived ? Math.min(1, Math.max(1, Math.round(input.reviveCount ?? 1))) : 0,
    reviveTransactionId: input.reviveTransactionId?.slice(0, 64),
  };

  state.scoresBySessionId[input.sessionId] = record;

  // Bounded retention (keep highest-value / most recent entries if exceeding cap)
  const keys = Object.keys(state.scoresBySessionId);
  if (keys.length > MAX_STORED_SCORES) {
    const oldest = Object.values(state.scoresBySessionId)
      .sort((a, b) => a.createdAtMs - b.createdAtMs)
      .slice(0, keys.length - MAX_STORED_SCORES);
    for (const item of oldest) {
      delete state.scoresBySessionId[item.sessionId];
    }
  }

  return { saved: true, duplicate: false, record, dirty: true };
}

function queryStateLeaderboard(
  state: PersistedLeaderboardState,
  params: {
    mode: OfficialLeaderboardMode;
    cycle?: LeaderboardCycle;
    page?: number;
    pageSize?: number;
    nowMs?: number;
  }
): OfficialLeaderboardQueryResult {
  const nowMs = params.nowMs ?? Date.now();
  const cycle: LeaderboardCycle = params.cycle || 'all_time';
  const cycleWindow = getLeaderboardCycleWindow(cycle, nowMs);
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const pageSize = Math.max(1, Math.min(50, Math.floor(params.pageSize ?? 20)));

  const filtered = Object.values(state.scoresBySessionId).filter((rec) => {
    if (rec.mode !== params.mode) return false;
    if (rec.validationStatus !== 'verified') return false;
    if (params.mode === 'sprint' && rec.lines < 40) return false;
    return isTimestampInCycle(rec.createdAtMs, cycleWindow);
  });

  filtered.sort((a, b) => {
    if (params.mode === 'sprint') {
      if (a.elapsedMs !== b.elapsedMs) return a.elapsedMs - b.elapsedMs;
      if (b.verifiedScore !== a.verifiedScore) return b.verifiedScore - a.verifiedScore;
      return a.createdAtMs - b.createdAtMs;
    }
    if (b.verifiedScore !== a.verifiedScore) return b.verifiedScore - a.verifiedScore;
    if (b.lines !== a.lines) return b.lines - a.lines;
    return a.createdAtMs - b.createdAtMs;
  });

  const totalCount = filtered.length;
  const startIdx = (page - 1) * pageSize;
  const entries = filtered.slice(startIdx, startIdx + pageSize);

  return {
    entries,
    totalCount,
    page,
    pageSize,
    hasMore: startIdx + pageSize < totalCount,
    cycle,
    cycleWindow,
    generatedAtMs: nowMs,
  };
}

export class MemoryOfficialLeaderboardStore implements DurableOfficialLeaderboardStore {
  private state: PersistedLeaderboardState = { version: 1, scoresBySessionId: {} };

  recordVerifiedScore(input: SaveOfficialScoreInput) {
    const out = saveScoreInState(this.state, input);
    return { saved: out.saved, duplicate: out.duplicate, record: out.record, reason: out.reason };
  }

  queryLeaderboard(params: {
    mode: OfficialLeaderboardMode;
    cycle?: LeaderboardCycle;
    page?: number;
    pageSize?: number;
    nowMs?: number;
  }): OfficialLeaderboardQueryResult {
    return queryStateLeaderboard(this.state, params);
  }

  getUserVerifiedScores(userId: string): OfficialScoreRecord[] {
    return Object.values(this.state.scoresBySessionId)
      .filter((s) => s.userId === userId)
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  }

  deleteUserScores(userId: string): number {
    let removed = 0;
    for (const [id, rec] of Object.entries(this.state.scoresBySessionId)) {
      if (rec.userId === userId) {
        delete this.state.scoresBySessionId[id];
        removed++;
      }
    }
    return removed;
  }
}

export class FileBackedOfficialLeaderboardStore implements DurableOfficialLeaderboardStore {
  private readonly filePath: string;
  private readonly lockPath: string;

  constructor(options?: { filePath?: string }) {
    this.filePath = resolveDurableStorePath({
      envVar: 'LEADERBOARD_STORE_PATH',
      defaultFileName: 'blocato-arcade-official-leaderboard.json',
      explicitPath: options?.filePath,
    });
    this.lockPath = `${this.filePath}.lock`;
  }

  private ensureDirectory(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private acquireLock(timeoutMs = 2000): void {
    this.ensureDirectory();
    const deadline = Date.now() + timeoutMs;
    const staleThresholdMs = 5000;
    while (true) {
      try {
        const fd = fs.openSync(this.lockPath, 'wx');
        fs.writeSync(fd, `${process.pid}:${Date.now()}`);
        fs.closeSync(fd);
        return;
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err;
        try {
          const stat = fs.statSync(this.lockPath);
          if (Date.now() - stat.mtimeMs > staleThresholdMs) {
            fs.unlinkSync(this.lockPath);
            continue;
          }
        } catch {
          continue;
        }
        if (Date.now() > deadline) {
          throw new Error('Timed out acquiring official leaderboard store lock.');
        }
        if (typeof SharedArrayBuffer !== 'undefined') {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
        }
      }
    }
  }

  private releaseLock(): void {
    try {
      fs.unlinkSync(this.lockPath);
    } catch {
      // ignore
    }
  }

  private readStateUnsafe(): PersistedLeaderboardState {
    if (!fs.existsSync(this.filePath)) {
      return { version: 1, scoresBySessionId: {} };
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw.trim()) return { version: 1, scoresBySessionId: {} };
      const parsed = JSON.parse(raw) as PersistedLeaderboardState;
      return {
        version: 1,
        scoresBySessionId:
          parsed.scoresBySessionId && typeof parsed.scoresBySessionId === 'object'
            ? parsed.scoresBySessionId
            : {},
      };
    } catch {
      return { version: 1, scoresBySessionId: {} };
    }
  }

  private writeStateAtomicUnsafe(state: PersistedLeaderboardState): void {
    this.ensureDirectory();
    const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  private withTransaction<T>(fn: (state: PersistedLeaderboardState) => { result: T; dirty: boolean }): T {
    this.acquireLock();
    try {
      const state = this.readStateUnsafe();
      const { result, dirty } = fn(state);
      if (dirty) {
        this.writeStateAtomicUnsafe(state);
      }
      return result;
    } finally {
      this.releaseLock();
    }
  }

  recordVerifiedScore(input: SaveOfficialScoreInput) {
    return this.withTransaction((state) => {
      const out = saveScoreInState(state, input);
      return {
        result: { saved: out.saved, duplicate: out.duplicate, record: out.record, reason: out.reason },
        dirty: out.dirty,
      };
    });
  }

  queryLeaderboard(params: {
    mode: OfficialLeaderboardMode;
    cycle?: LeaderboardCycle;
    page?: number;
    pageSize?: number;
    nowMs?: number;
  }): OfficialLeaderboardQueryResult {
    return this.withTransaction((state) => ({
      result: queryStateLeaderboard(state, params),
      dirty: false,
    }));
  }

  getUserVerifiedScores(userId: string): OfficialScoreRecord[] {
    return this.withTransaction((state) => ({
      result: Object.values(state.scoresBySessionId)
        .filter((s) => s.userId === userId)
        .sort((a, b) => b.createdAtMs - a.createdAtMs),
      dirty: false,
    }));
  }

  deleteUserScores(userId: string): number {
    return this.withTransaction((state) => {
      let removed = 0;
      for (const [id, rec] of Object.entries(state.scoresBySessionId)) {
        if (rec.userId === userId) {
          delete state.scoresBySessionId[id];
          removed++;
        }
      }
      return { result: removed, dirty: removed > 0 };
    });
  }
}

export const officialLeaderboardStore = new FileBackedOfficialLeaderboardStore();
